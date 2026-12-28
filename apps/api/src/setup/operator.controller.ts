import {
  ConflictException,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  CONFIG,
  PrismaService,
  recordSecurityEvent,
  saveSecurityEvent,
} from '@slopslap/backend';
import type { Request, Response } from 'express';
import { SessionGuard, type SignedInRequest } from '../auth/session.guard.js';
import type { Config } from '../config/config.js';
import { AccessDenials } from '../operations/access-denials.js';
import { SetupChange } from './setup-change.js';
import { SetupProof } from './setup-proof.js';

/** The steps between the GitHub App and the first operator. */
@Controller('setup')
export class OperatorController {
  private readonly proof: SetupProof;

  constructor(
    @Inject(CONFIG) config: Config,
    private readonly prisma: PrismaService,
    private readonly denials: AccessDenials,
    private readonly change: SetupChange,
  ) {
    this.proof = new SetupProof(config);
  }

  /** Make the signed-in user the operator. This works once. */
  @Post('operator')
  @HttpCode(204)
  @UseGuards(SessionGuard)
  async claim(@Req() request: SignedInRequest): Promise<void> {
    await this.requireProof(request, request.user.id);
    const { accountId } = await this.prisma.account.findFirstOrThrow({
      where: { userId: request.user.id, providerId: 'github' },
    });
    await this.prisma.$transaction(async (tx) => {
      // Two people can try at the same time, so the condition is part of the change.
      const { count } = await tx.installation.updateMany({
        where: { id: 1, operatorGithubId: null },
        data: { operatorGithubId: accountId },
      });
      if (count === 0) throw new ConflictException();
      await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: request.user.id });
    });
  }

  /**
   * Forget the GitHub App, for example because its client secret is wrong and nobody can sign in. Only possible while
   * there is no operator. The App stays on GitHub.
   */
  @Post('github-app/forget')
  async forget(@Req() request: Request, @Res() response: Response): Promise<void> {
    await this.requireProof(request);
    const { count } = await this.prisma.installation.updateMany({
      where: { id: 1, operatorGithubId: null },
      data: {
        githubAppId: null,
        githubAppSlug: null,
        githubClientId: null,
        githubClientSecret: null,
        githubPrivateKey: null,
        githubWebhookSecret: null,
      },
    });
    if (count === 0) throw new ConflictException();
    await recordSecurityEvent(this.prisma, { action: 'configure', outcome: 'succeeded' });
    response.once('close', () => this.change.announce());
    response.status(204).end();
  }

  private async requireProof(request: Request, actorId?: string): Promise<void> {
    if (this.proof.isValid(request)) return;
    await this.denials.record({ action: 'configure', actorId });
    throw new ForbiddenException();
  }
}
