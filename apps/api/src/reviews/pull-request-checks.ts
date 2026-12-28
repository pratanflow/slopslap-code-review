import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  describeError,
  GitHubApp,
  GitHubUnavailableError,
  type OpenPullRequest,
  type Prisma,
  PrismaService,
  type Repository,
} from '@slopslap/backend';
import { disconnectRemoved } from '../access/disconnect-removed.js';
import { ReviewSchedule, ScheduleConflictError } from './review-schedule.js';

const LOOP_INTERVAL_MS = 1000;
/** Notices a change within two minutes, even if one check fails (NFR-PERF-006). */
const CHECK_INTERVAL_MS = 55 * 1000;
/** Used when little of GitHub's limit is left, so that the reviews can still use it. */
const SLOW_INTERVAL_MS = 5 * 60 * 1000;
const SLOW_BELOW = 0.2;
/** How many repositories to ask about at once. */
const BATCH_SIZE = 20;
const ACTIVE_REVIEW: Prisma.ReviewWhereInput = { status: { in: ['queued', 'running'] } };

/**
 * Asks GitHub regularly what changed in the connected repositories, so that reviews start without webhooks
 * (ADR 0022). With webhooks, it finds the events that were lost. Several API processes can safely run it.
 */
@Injectable()
export class PullRequestChecks implements OnApplicationShutdown {
  private readonly logger = new Logger(PullRequestChecks.name);
  /** The last answer about each repository. Only saves requests, so it can be lost. */
  private readonly etags = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
    private readonly schedule: ReviewSchedule,
  ) {}

  start(): void {
    void this.run();
  }

  onApplicationShutdown(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  /** Check the repositories whose time has come. */
  async checkDue(now: Date): Promise<void> {
    // Two small questions. As one, PostgreSQL can expect millions of rows while it knows little about the tables, and
    // then prepares for them every second.
    const due = await this.prisma.repositoryCheck.findMany({
      where: { dueAt: { lte: now }, repository: { disconnectedAt: null } },
      include: { repository: true },
      orderBy: { dueAt: 'asc' },
      take: BATCH_SIZE,
    });
    const added = await this.prisma.repository.findMany({ where: { disconnectedAt: null, check: null }, take: BATCH_SIZE });
    const repositories = [...due.map(({ repository }) => repository), ...added].slice(0, BATCH_SIZE);
    await Promise.all(repositories.map((repository) => this.checkOne(repository, now)));
  }

  private async run(): Promise<void> {
    try {
      await this.checkDue(new Date());
    } catch (error) {
      this.logger.warn({ operation: 'check for changes', outcome: 'failed', ...describeError(error) });
    }
    if (!this.isStopped) this.timer = setTimeout(() => void this.run(), LOOP_INTERVAL_MS);
  }

  private async checkOne(repository: Repository, now: Date): Promise<void> {
    const repositoryId = repository.id;
    try {
      await this.prisma.repositoryCheck.createMany({ data: { repositoryId, dueAt: now }, skipDuplicates: true });
      // Only one API process may take it. If this one stops, the next check follows at the usual time.
      const { count } = await this.prisma.repositoryCheck.updateMany({
        where: { repositoryId, dueAt: { lte: now } },
        data: { dueAt: after(now, CHECK_INTERVAL_MS) },
      });
      if (count > 0) await this.check(repository, now);
    } catch (error) {
      // An event changed a pull request at the same time. The next check compares it again.
      if (error instanceof ScheduleConflictError) return;
      if (error instanceof GitHubUnavailableError) await this.postpone(repository, now, error.retryAfterMs);
      // One repository must not stop the others.
      this.logger.warn({ operation: 'check a repository', outcome: 'failed', repositoryId, ...describeError(error) });
    }
  }

  private async check(repository: Repository, now: Date): Promise<void> {
    const { id: repositoryId } = repository;
    const check = await this.prisma.repositoryCheck.findUnique({ where: { repositoryId } });
    // Disconnected and connected again in the meantime.
    if (!check) return;
    const etag = check.hasBaseline ? (this.etags.get(repositoryId) ?? null) : null;
    const answer = await this.github.listChangedPullRequests(repository, etag);
    if (!answer) {
      this.etags.delete(repositoryId);
      await this.prisma.$transaction((tx) => disconnectRemoved(tx, repository));
      return;
    }
    if (answer.remaining < SLOW_BELOW) await this.postpone(repository, now, SLOW_INTERVAL_MS);
    if (!answer.pullRequests) return;

    // If anything fails below, the next check must get the whole answer again.
    this.etags.delete(repositoryId);
    if (check.hasBaseline) await this.compare(repository, answer.pullRequests, now);
    else await this.saveBaseline(repositoryId, answer.pullRequests);
    if (answer.etag) this.etags.set(repositoryId, answer.etag);
  }

  /** Note what is open already, so that connecting a repository does not start a review of everything. */
  private async saveBaseline(repositoryId: string, open: OpenPullRequest[]): Promise<void> {
    const ready = open.filter(({ isDraft }) => !isDraft);
    await this.prisma.$transaction([
      this.prisma.pullRequest.updateMany({ where: { repositoryId }, data: { baselineSha: null } }),
      ...ready.map(({ number, headSha: baselineSha }) =>
        this.prisma.pullRequest.upsert({
          where: { repositoryId_number: { repositoryId, number } },
          create: { repositoryId, number, baselineSha },
          update: { baselineSha },
        }),
      ),
      this.prisma.repositoryCheck.updateMany({ where: { repositoryId }, data: { hasBaseline: true } }),
    ]);
  }

  private async compare(repository: Repository, open: OpenPullRequest[], now: Date): Promise<void> {
    const numbers = open.map(({ number }) => number);
    const known = await this.prisma.pullRequest.findMany({
      where: {
        repositoryId: repository.id,
        // The closed ones only matter if something still waits for them.
        OR: [{ number: { in: numbers } }, { baselineSha: { not: null } }, { reviewDueAt: { not: null } }, { reviews: { some: ACTIVE_REVIEW } }],
      },
      include: { reviews: { where: ACTIVE_REVIEW, take: 1 } },
    });
    const rows = new Map(known.map((row) => [row.number, row]));
    const ready = new Map(open.filter(({ isDraft }) => !isDraft).map((one) => [one.number, one]));

    // After any change, the first revision is like every other. A pull request that was closed or a draft and becomes
    // ready again gets a review, even without a new commit.
    const outdated = known.filter(
      ({ number, baselineSha }) => baselineSha && ready.get(number)?.headSha !== baselineSha,
    );
    if (outdated.length > 0) {
      await this.prisma.pullRequest.updateMany({
        where: { id: { in: outdated.map(({ id }) => id) } },
        data: { baselineSha: null },
      });
    }

    for (const { number, headSha } of ready.values()) {
      const row = rows.get(number);
      if (headSha === row?.scheduledSha || headSha === row?.baselineSha) continue;
      // Without an earlier revision, it was just opened or marked ready, so nobody waits for more commits.
      const isPush = Boolean(row?.scheduledSha ?? row?.baselineSha);
      await this.update(repository, number, isPush ? 'push' : 'ready', now);
    }
    for (const { number, reviewDueAt, reviews } of known) {
      // Stop what is waiting or running, because nobody may publish it (FR-PR-003).
      if (!ready.has(number) && (reviewDueAt || reviews.length > 0)) {
        await this.update(repository, number, 'push', now);
      }
    }
  }

  /** The list can be older than an event, so this asks GitHub about the pull request itself. */
  private async update(repository: Repository, number: number, trigger: 'ready' | 'push', now: Date): Promise<void> {
    const change = await this.schedule.compare(repository, number, trigger, now);
    if (change) await this.prisma.$transaction((tx) => this.schedule.apply(tx, change));
  }

  /** Wait longer than usual. All repositories of an installation share GitHub's limit. */
  private async postpone({ installationId }: Repository, now: Date, delayMs: number): Promise<void> {
    if (delayMs <= CHECK_INTERVAL_MS) return;
    const dueAt = after(now, delayMs);
    await this.prisma.repositoryCheck.updateMany({
      where: { repository: { installationId }, dueAt: { lt: dueAt } },
      data: { dueAt },
    });
  }
}

function after(now: Date, delayMs: number): Date {
  return new Date(now.getTime() + delayMs);
}
