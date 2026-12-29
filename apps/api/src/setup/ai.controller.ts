import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  type AiCheckFailure,
  type AiToolSetupFailure,
  CONFIG,
  encryptApiKey,
  PrismaService,
  readInstallation,
  ReviewAi,
  saveSecurityEvent,
  updateInstallation,
} from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { Auth } from '../auth/auth.js';
import { AUTH } from '../auth/auth.token.js';
import type { Config } from '../config/config.js';
import { OPERATIONS_PATH } from '../operations/require-operator.js';

interface Model {
  id: string;
  name: string;
  note: string;
}

export interface AiSettings {
  /** False if the environment chooses the AI, so it cannot be changed here. */
  isGuided: boolean;
  /** Where to install the GitHub App. Null if the environment names it. */
  installUrl: string | null;
  chosen: { reviewAi: ReviewAi; reviewModel: string } | null;
  /** What the machine of the worker has. */
  tools: { name: ReviewAi; version: string | null; isSignedIn: boolean; models: Model[] }[];
  /** The dashboard asked for the tools, and no worker has answered yet. */
  isScanning: boolean;
  /** The last request to install a tool or to sign in to it. */
  toolSetup: {
    tool: ReviewAi;
    /** The page of the provider. Null until the tool has asked for it. */
    signInUrl: string | null;
    isFinished: boolean;
    failure: AiToolSetupFailure | null;
  } | null;
  /** The last test request. */
  check: {
    id: string;
    reviewAi: ReviewAi;
    reviewModel: string;
    isFinished: boolean;
    failure: AiCheckFailure | null;
  } | null;
}

/** Chooses what asks the model. The worker does the work, because only it runs where the AI tools are. */
@Controller(`${OPERATIONS_PATH}/ai`)
export class AiController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async show(): Promise<AiSettings> {
    if (!this.config.setup) {
      return { isGuided: false, installUrl: null, chosen: null, tools: [], isScanning: false, toolSetup: null, check: null };
    }
    const [installation, tools, toolSetup, check] = await Promise.all([
      readInstallation(this.prisma),
      this.prisma.aiTool.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.aiToolSetup.findFirst({ orderBy: { createdAt: 'desc' } }),
      this.prisma.aiCheck.findFirst({ orderBy: { createdAt: 'desc' } }),
    ]);
    const { githubAppSlug, reviewAi, reviewModel, scanRequestedAt, scannedAt } = installation!;
    return {
      isGuided: true,
      installUrl: `https://github.com/apps/${githubAppSlug}/installations/new`,
      chosen: reviewAi && reviewModel ? { reviewAi, reviewModel } : null,
      tools: tools.map(({ name, version, isSignedIn, models }) => ({ name, version, isSignedIn, models: models as unknown as Model[] })),
      isScanning: scanRequestedAt !== null && (scannedAt === null || scannedAt < scanRequestedAt),
      toolSetup: toolSetup && {
        tool: toolSetup.tool,
        signInUrl: toolSetup.signInUrl,
        isFinished: toolSetup.finishedAt !== null,
        failure: toolSetup.failure,
      },
      // Never the key, not even encrypted.
      check: check && {
        id: check.id,
        reviewAi: check.reviewAi,
        reviewModel: check.reviewModel,
        isFinished: check.finishedAt !== null,
        failure: check.failure,
      },
    };
  }

  /** Ask the worker which AI tools its machine has. */
  @Post('scan')
  @HttpCode(202)
  async scan(): Promise<void> {
    this.requireSetup();
    await updateInstallation(this.prisma, { scanRequestedAt: new Date() });
  }

  /** Ask the worker to install a tool if it is missing, and to start its sign-in. */
  @Post('tools')
  @HttpCode(202)
  async setUpTool(@Req() request: Request, @Body() body?: { tool?: unknown }): Promise<void> {
    this.requireSetup();
    const tool = (['claudeCode', 'codex'] as const).find((name) => name === body?.tool);
    if (!tool) throw new BadRequestException();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    await this.prisma.$transaction(async (tx) => {
      // The worker notices that an earlier one is gone, and stops it.
      await tx.aiToolSetup.deleteMany();
      await tx.aiToolSetup.create({ data: { tool } });
      await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: session?.user.id });
    });
  }

  /** Ask the worker to send a test request. */
  @Post('checks')
  @HttpCode(202)
  async check(@Body() body?: { reviewAi?: unknown; reviewModel?: unknown; openRouterApiKey?: unknown }) {
    const { installationKey } = this.requireSetup();
    const reviewAi = Object.values(ReviewAi).find((name) => name === body?.reviewAi);
    const reviewModel = typeof body?.reviewModel === 'string' ? body.reviewModel.trim() : '';
    // The name becomes an argument of the tool, so it must not look like an option.
    if (!reviewAi || !/^[\w~][\w.:/~[\]-]{0,199}$/.test(reviewModel)) throw new BadRequestException();
    let openRouterApiKey: string | null = null;
    if (reviewAi === 'openrouter') {
      const entered = typeof body?.openRouterApiKey === 'string' ? body.openRouterApiKey.trim() : '';
      // Without a new key, only the model changes.
      openRouterApiKey = entered ? encryptApiKey(installationKey, entered) : await this.findSavedKey();
      if (!openRouterApiKey) throw new BadRequestException();
    }
    await this.prisma.$transaction([
      this.prisma.aiCheck.deleteMany(),
      this.prisma.aiCheck.create({ data: { reviewAi, reviewModel, openRouterApiKey } }),
    ]);
  }

  /** Use what the last test request used, if the model answered. */
  @Put()
  @HttpCode(204)
  async choose(@Req() request: Request, @Body() body?: { checkId?: unknown; hasConfirmed?: unknown }): Promise<void> {
    this.requireSetup();
    // The operator has read who gets the code (FR-SETUP-003).
    if (typeof body?.checkId !== 'string' || body.hasConfirmed !== true) throw new BadRequestException();
    const check = await this.prisma.aiCheck.findUnique({ where: { id: body.checkId } });
    if (!check?.finishedAt || check.failure) throw new ConflictException();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    const { reviewAi, reviewModel, openRouterApiKey } = check;
    await this.prisma.$transaction(async (tx) => {
      await tx.installation.update({ where: { id: 1 }, data: { reviewAi, reviewModel, openRouterApiKey } });
      await tx.aiCheck.deleteMany();
      await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: session?.user.id });
    });
  }

  private async findSavedKey(): Promise<string | null> {
    const check = await this.prisma.aiCheck.findFirst({ where: { reviewAi: 'openrouter' } });
    return check?.openRouterApiKey ?? (await readInstallation(this.prisma))?.openRouterApiKey ?? null;
  }

  private requireSetup() {
    if (!this.config.setup) throw new ConflictException();
    return this.config.setup;
  }
}
