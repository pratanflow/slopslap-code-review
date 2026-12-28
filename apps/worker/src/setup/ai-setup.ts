import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type AiCheck,
  type AiCheckFailure,
  CONFIG,
  describeError,
  PrismaService,
  readAiChoice,
  readInstallation,
} from '@slopslap/backend';
import { z } from 'zod';
import type { WorkerBaseConfig } from '../config/config.js';
import { connectAi } from '../inference/connect-ai.js';
import {
  InferenceError,
  NoPrivateRouteError,
  TransientInferenceError,
  UnusableAnswerError,
} from '../inference/inference-client.js';
import { findAiTools } from './find-ai-tools.js';

/** How long somebody at the dashboard waits at most until the worker notices a request. */
const INTERVAL_MS = 3 * 1000;
const CHECK_TIMEOUT_MS = 90 * 1000;
/** A test request that takes longer belongs to a worker that stopped. */
const ABANDONED_MS = 2 * CHECK_TIMEOUT_MS;

/**
 * Does what the dashboard asks for while somebody chooses the AI. Only the worker can, because it runs where the AI
 * tools are. The database is the only connection between the two.
 */
@Injectable()
export class AiSetup implements OnApplicationShutdown {
  private readonly logger = new Logger(AiSetup.name);
  private readonly stopped = new AbortController();
  private running: Promise<void> | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerBaseConfig,
    private readonly prisma: PrismaService,
  ) {}

  start(): void {
    if (this.config.installationKey) this.running ??= this.repeat();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped.abort();
    await this.running;
  }

  /** Do everything that is waiting. */
  async step(): Promise<void> {
    await this.scan();
    await this.check();
  }

  private async repeat(): Promise<void> {
    while (!this.stopped.signal.aborted) {
      try {
        await this.step();
      } catch (error) {
        if (this.stopped.signal.aborted) return;
        this.logger.error({ operation: 'set up the AI', outcome: 'failed', ...describeError(error) });
      }
      await pause(INTERVAL_MS, this.stopped.signal);
    }
  }

  private async scan(): Promise<void> {
    const installation = await readInstallation(this.prisma);
    const { scanRequestedAt = null, scannedAt = null } = installation ?? {};
    if (!scanRequestedAt || (scannedAt && scannedAt >= scanRequestedAt)) return;
    const tools = await findAiTools();
    await this.prisma.$transaction([
      ...tools.map((tool) => this.prisma.aiTool.upsert({ where: { name: tool.name }, create: tool, update: tool })),
      // Not the current time, so that a request which arrived meanwhile starts another scan.
      this.prisma.installation.update({ where: { id: 1 }, data: { scannedAt: scanRequestedAt } }),
    ]);
  }

  private async check(): Promise<void> {
    const abandoned = new Date(Date.now() - ABANDONED_MS);
    const isOpen = { finishedAt: null, OR: [{ startedAt: null }, { startedAt: { lt: abandoned } }] };
    const check = await this.prisma.aiCheck.findFirst({ where: isOpen });
    if (!check) return;
    // Only one worker may take it.
    const { count } = await this.prisma.aiCheck.updateMany({
      where: { id: check.id, ...isOpen },
      data: { startedAt: new Date() },
    });
    if (count === 0) return;
    const failure = await this.ask(check);
    // It may be gone, because the operator started another one.
    await this.prisma.aiCheck.updateMany({ where: { id: check.id }, data: { finishedAt: new Date(), failure } });
  }

  /** Ask for a short answer in a fixed form, as a review does. No code of a repository is sent. */
  private async ask(check: AiCheck): Promise<AiCheckFailure | null> {
    const signal = AbortSignal.any([this.stopped.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]);
    try {
      const choice = readAiChoice(check, this.config.installationKey!)!;
      await connectAi(choice).ask(
        {
          model: choice.reviewModel,
          instructions: 'Answer the question in the requested form.',
          content: 'Is 7 a prime number?',
          answer: z.object({ isPrime: z.boolean() }),
          // Enough for a model that thinks first.
          maxTokens: 4000,
        },
        signal,
      );
      return null;
    } catch (error) {
      this.stopped.signal.throwIfAborted();
      if (signal.aborted || error instanceof TransientInferenceError) return 'unavailable';
      if (error instanceof NoPrivateRouteError) return 'unroutable';
      if (error instanceof UnusableAnswerError) return 'unusable';
      if (error instanceof InferenceError) return 'rejected';
      throw error;
    }
  }
}

/** Wait, but not longer than the worker runs. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(end, ms);
    function end() {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    }
    signal.addEventListener('abort', end);
    if (signal.aborted) end();
  });
}
