import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { CONFIG, PrismaService, readInstallation, recordSecurityEvent } from '@slopslap/backend';
import type { Request, Response } from 'express';
import type { BaseConfig } from '../config/config.js';
import { AccessDenials } from '../operations/access-denials.js';
import { SetupProof } from './setup-proof.js';

/** Which steps are done. Anyone may see this, so it has no names. */
export interface SetupStatus {
  /** False if the environment configures everything. */
  isGuided: boolean;
  /** This browser entered the code. */
  hasCode: boolean;
  hasGitHubApp: boolean;
  hasOperator: boolean;
  hasAi: boolean;
}

@Controller('setup')
export class SetupController {
  private readonly proof: SetupProof;

  constructor(
    @Inject(CONFIG) private readonly config: BaseConfig,
    private readonly prisma: PrismaService,
    private readonly denials: AccessDenials,
  ) {
    this.proof = new SetupProof(config);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async show(@Req() request: Request): Promise<SetupStatus> {
    if (!this.config.setup) {
      return { isGuided: false, hasCode: false, hasGitHubApp: true, hasOperator: true, hasAi: true };
    }
    const installation = await readInstallation(this.prisma);
    return {
      isGuided: true,
      hasCode: this.proof.isValid(request),
      hasGitHubApp: Boolean(installation?.githubAppId),
      hasOperator: Boolean(installation?.operatorGithubId),
      hasAi: Boolean(installation?.reviewAi),
    };
  }

  @Post('code')
  @HttpCode(204)
  async enterCode(@Body() body: { code?: unknown } | undefined, @Res({ passthrough: true }) response: Response) {
    if (typeof body?.code !== 'string') throw new BadRequestException();
    // The code has no use once somebody is the operator.
    if ((await readInstallation(this.prisma))?.operatorGithubId) throw new ConflictException();
    if (!this.proof.enter(body.code.trim(), response)) {
      await this.denials.record({ action: 'configure' });
      throw new ForbiddenException();
    }
    await recordSecurityEvent(this.prisma, { action: 'configure', outcome: 'succeeded' });
  }
}
