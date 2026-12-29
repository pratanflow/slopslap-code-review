import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type AiCheck,
  type AiCheckFailure,
  type AiToolSetup,
  type AiToolSetupFailure,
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
import { installTool, signInToTool } from './connect-ai-tool.js';
import { findAiTool, findAiTools, type FoundTool } from './find-ai-tools.js';

/** How long somebody at the dashboard waits at most until the worker notices a request. */
const INTERVAL_MS = 3 * 1000;
const CHECK_TIMEOUT_MS = 90 * 1000;
/** A test request that takes longer belongs to a worker that stopped. */
const ABANDONED_MS = 2 * CHECK_TIMEOUT_MS;

/** How long the operator has for the page of the provider. */
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
/** How often to look whether the sign-in is still wanted, and whether it happened in a terminal instead. */
const SIGN_IN_WATCH_MS = 5 * 1000;
/** Longer than an installation and a sign-in together. */
const SETUP_ABANDONED_MS = 20 * 60 * 1000;

/**
 * Does what the dashboard asks for while somebody chooses the AI. Only the worker can, because it runs where the AI
 * tools are. The database is the only connection between the two.
 */
@Injectable()
export class AiSetup implements OnApplicationShutdown {
  private readonly logger = new Logger(AiSetup.name);
  private readonly stopped = new AbortController();
  private running: Promise<unknown> | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerBaseConfig,
    private readonly prisma: PrismaService,
  ) {}

  start(): void {
    if (!this.config.installationKey) return;
    // Waiting for a sign-in must not hold up the rest.
    this.running ??= Promise.all([this.repeat(() => this.step()), this.repeat(() => this.connect())]);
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

  /** Install a tool and sign in to it, if the dashboard asked for it (FR-SETUP-003). */
  async connect(): Promise<void> {
    const abandoned = new Date(Date.now() - SETUP_ABANDONED_MS);
    const isOpen = { finishedAt: null, OR: [{ startedAt: null }, { startedAt: { lt: abandoned } }] };
    const setup = await this.prisma.aiToolSetup.findFirst({ where: isOpen });
    if (!setup) return;
    const save = async (data: Partial<AiToolSetup>) =>
      (await this.prisma.aiToolSetup.updateMany({ where: { id: setup.id }, data })).count > 0;
    const { count } = await this.prisma.aiToolSetup.updateMany({
      where: { id: setup.id, ...isOpen },
      data: { startedAt: new Date(), signInUrl: null },
    });
    if (count === 0 || setup.tool === 'openrouter') return;
    try {
      const failure = await this.prepare(setup.tool, save);
      await save({ finishedAt: new Date(), signInUrl: null, failure });
    } catch (error) {
      // The next worker starts again, for example after an update of Slopslap.
      await save({ startedAt: null, signInUrl: null });
      throw error;
    }
  }

  private async prepare(
    name: 'claudeCode' | 'codex',
    save: (data: Partial<AiToolSetup>) => Promise<boolean>,
  ): Promise<AiToolSetupFailure | null> {
    let tool = await findAiTool(name);
    if (!tool.version) {
      await installTool(name, this.stopped.signal);
      this.stopped.signal.throwIfAborted();
      tool = await findAiTool(name);
      await this.saveTools([tool]);
      if (!tool.version) return 'install';
    }
    if (!tool.isSignedIn) {
      const settled = new AbortController();
      const signal = AbortSignal.any([this.stopped.signal, settled.signal, AbortSignal.timeout(SIGN_IN_TIMEOUT_MS)]);
      const watch = async () => {
        while (!signal.aborted) {
          await pause(SIGN_IN_WATCH_MS, signal);
          // The operator chose something else, or signed in with a terminal.
          if (!signal.aborted && (!(await save({})) || (await findAiTool(name)).isSignedIn)) settled.abort();
        }
      };
      await Promise.all([
        signInToTool(name, async (signInUrl) => void (await save({ signInUrl })), signal).finally(() => settled.abort()),
        watch(),
      ]);
      this.stopped.signal.throwIfAborted();
      tool = await findAiTool(name);
    }
    await this.saveTools([tool]);
    return tool.isSignedIn ? null : 'signIn';
  }

  private async saveTools(tools: FoundTool[]): Promise<void> {
    await this.prisma.$transaction(
      tools.map((tool) => this.prisma.aiTool.upsert({ where: { name: tool.name }, create: tool, update: tool })),
    );
  }

  private async repeat(work: () => Promise<void>): Promise<void> {
    while (!this.stopped.signal.aborted) {
      try {
        await work();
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
    await this.saveTools(await findAiTools());
    // Not the current time, so that a request which arrived meanwhile starts another scan.
    await this.prisma.installation.update({ where: { id: 1 }, data: { scannedAt: scanRequestedAt } });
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
