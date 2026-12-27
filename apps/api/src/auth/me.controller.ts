import { Controller, Get, Header, Inject, Req, UseGuards } from '@nestjs/common';
import { PrismaService } from '@slopslap/backend';
import type { Config } from '../config/config.js';
import { CONFIG } from '../config/config.module.js';
import { isOperator } from '../operations/require-operator.js';
import { SessionGuard, type SignedInRequest } from './session.guard.js';

@Controller('me')
@UseGuards(SessionGuard)
export class MeController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async show(@Req() request: SignedInRequest) {
    const { id, name, image } = request.user;
    // Only decides whether the dashboard shows a link. The operator pages check it again.
    return { id, name, image, isOperator: await isOperator(this.prisma, this.config.operatorGithubIds, id) };
  }
}
