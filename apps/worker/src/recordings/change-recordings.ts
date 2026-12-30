import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type ChangeRecordingFailure,
  CONFIG,
  describeError,
  GitHubApp,
  inContext,
  type Prisma,
  PrismaService,
  type PullRequest,
  type Repository,
  type Review,
} from '@slopslap/backend';
import type { WorkerConfig } from '../config/config.js';
import { ReviewInputReader } from '../context/review-input-reader.js';
import { redactSecrets } from '../context/secrets.js';
import { connectAi, readAi } from '../inference/connect-ai.js';
import { InferenceError } from '../inference/inference-client.js';
import { ReviewCheckpoints, storable } from '../reviews/review-checkpoints.js';
import { type ChangeResult, type ChangeScript, recordChange } from './record-change.js';
import { Recorder } from './recorder.js';

/** How long somebody waits at most until the worker notices the button. */
const INTERVAL_MS = 3 * 1000;
const TIMEOUT_MS = 10 * 60 * 1000;
/** A recording that takes longer belongs to a worker that stopped. */
const ABANDONED_MS = TIMEOUT_MS + 60 * 1000;

type Target = Review & { pullRequest: PullRequest & { repository: Repository } };

/**
 * Records what a pull request does when somebody presses the button in its report (FR-VERIFY-004). The database holds
 * the request. Several workers can safely run this.
 */
@Injectable()
export class ChangeRecordings implements OnApplicationShutdown {
  private readonly logger = new Logger(ChangeRecordings.name);
  private readonly stopped = new AbortController();
  private running: Promise<void> | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerConfig,
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly inputs: ReviewInputReader,
  ) {}

  start(): void {
    this.running ??= this.loop();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped.abort();
    await this.running;
  }

  /** Record the change that waits the longest. Return whether there was one. */
  async step(recorder = this.config.recorderImage ? new Recorder(this.config.recorderImage) : null): Promise<boolean> {
    // Do not start again by itself, because each start can cost something.
    await this.prisma.changeRecording.updateMany({
      where: { finishedAt: null, startedAt: { lt: new Date(Date.now() - ABANDONED_MS) } },
      data: { finishedAt: new Date(), failure: 'unavailable' },
    });
    const isWaiting = { finishedAt: null, startedAt: null };
    const next = await this.prisma.changeRecording.findFirst({
      where: { ...isWaiting, review: { pullRequest: { repository: { disconnectedAt: null } } } },
      orderBy: { requestedAt: 'asc' },
      include: { review: { include: { pullRequest: { include: { repository: true } } } } },
    });
    if (!next) return false;
    const { reviewId, review } = next;
    const startedAt = new Date();
    // Only one worker may take it.
    const { count } = await this.prisma.changeRecording.updateMany({ where: { reviewId, ...isWaiting }, data: { startedAt } });
    if (count === 0) return true;
    const result = await inContext({ reviewId }, () => this.record(review, recorder));
    // Somebody may have deleted the repository in the meantime.
    await this.prisma.changeRecording.updateMany({
      where: { reviewId, startedAt, finishedAt: null },
      data: { finishedAt: new Date(), ...toRow(result) },
    });
    return true;
  }

  private async record(review: Target, recorder: Pick<Recorder, 'record'> | null): Promise<ChangeResult> {
    if (!recorder) return { failure: 'off' };
    const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(TIMEOUT_MS)]);
    try {
      const { repository, number } = review.pullRequest;
      const description = await this.github.readDescription(repository, number);
      if (!description) return { failure: 'unavailable' };
      const [title, body, input, previous, ai] = await Promise.all([
        redactSecrets('title.md', description.title),
        redactSecrets('body.md', description.body),
        this.inputs.read(repository, description.baseSha, review.headSha, signal),
        this.findPrevious(review),
        readAi(this.config, this.prisma),
      ]);
      const client = new ReviewCheckpoints(this.prisma, review).meter(connectAi(ai), 'demonstration');
      return await recordChange({ title, body }, input, ai.reviewModel, client, recorder, previous, signal);
    } catch (error) {
      const failure: ChangeRecordingFailure = !signal.aborted && error instanceof InferenceError ? 'ai' : 'unavailable';
      this.logger.warn({ operation: 'record a change', outcome: 'failed', ...describeError(error) });
      return { failure };
    }
  }

  /** Find the last script for this pull request in which everything was as expected. */
  private async findPrevious({ id, pullRequestId }: Review): Promise<ChangeScript | null> {
    const found = await this.prisma.changeRecording.findFirst({
      where: { reviewId: { not: id }, review: { pullRequestId }, finishedAt: { not: null }, failure: null },
      orderBy: { finishedAt: 'desc' },
      omit: { image: true, video: true },
    });
    const checks = (found?.checks ?? []) as { isMet: boolean }[];
    if (!found?.script || !found.basis || !checks.every(({ isMet }) => isMet)) return null;
    return {
      title: found.title ?? '',
      notShown: found.notShown as string[],
      script: { browser: found.browser ?? false, script: found.script, stubs: found.stubs as { specifier: string; code: string }[] },
      basis: found.basis,
    };
  }

  private async loop(): Promise<void> {
    const { signal } = this.stopped;
    while (!signal.aborted) {
      let hasMore = false;
      try {
        hasMore = await this.step();
      } catch (error) {
        this.logger.warn({ operation: 'find requested recordings', outcome: 'failed', ...describeError(error) });
      }
      if (!hasMore) await sleep(INTERVAL_MS, undefined, { signal }).catch(() => {});
    }
  }
}

function toRow(result: ChangeResult): Prisma.ChangeRecordingUncheckedUpdateManyInput {
  if ('failure' in result) return storable({ failure: result.failure, reason: result.reason ?? null }) as object;
  const { title, notShown, script, basis, recorded, isReused } = result;
  const { checks, image, video } = recorded;
  return { ...(storable({ title, notShown, ...script, basis, checks, isReused }) as object), image, video };
}
