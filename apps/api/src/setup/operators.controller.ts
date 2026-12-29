import {
  BadGatewayException,
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { CONFIG, PrismaService, readInstallation, saveSecurityEvent } from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { Auth } from '../auth/auth.js';
import { AUTH } from '../auth/auth.token.js';
import type { Config } from '../config/config.js';
import { OPERATIONS_PATH } from '../operations/require-operator.js';
import { findPerson } from './github-pages.js';

export interface OperatorView {
  githubId: string;
  /** Null if this person is only known by the ID. */
  name: string | null;
  isYou: boolean;
  /** False for the person who set Slopslap up, for those in the settings file, and for yourself. */
  canRemove: boolean;
}

/** Shows and changes who may operate Slopslap (FR-SETUP-006). */
@Controller(`${OPERATIONS_PATH}/operators`)
export class OperatorsController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: Request): Promise<{ operators: OperatorView[] }> {
    const [installation, added, you] = await Promise.all([
      readInstallation(this.prisma),
      this.prisma.operator.findMany({ orderBy: { createdAt: 'asc' } }),
      this.findYou(request),
    ]);
    const chosen = this.config.setup && installation?.operatorGithubId;
    const fixed = [...new Set([...(chosen ? [chosen] : []), ...this.config.operatorGithubIds])];
    const accounts = await this.prisma.account.findMany({
      where: { providerId: 'github', accountId: { in: fixed } },
      include: { user: { select: { name: true } } },
    });
    const isYou = (githubId: string) => githubId === you.githubId;
    return {
      operators: [
        ...fixed.map((githubId) => ({
          githubId,
          name: accounts.find(({ accountId }) => accountId === githubId)?.user.name ?? null,
          isYou: isYou(githubId),
          canRemove: false,
        })),
        ...added
          .filter(({ githubId }) => !fixed.includes(githubId))
          .map(({ githubId, login }) => ({ githubId, name: login, isYou: isYou(githubId), canRemove: !isYou(githubId) })),
      ],
    };
  }

  @Post()
  @HttpCode(204)
  async add(@Req() request: Request, @Body() body?: { login?: unknown }): Promise<void> {
    const login = body?.login;
    // The rules of GitHub for the names of accounts.
    if (typeof login !== 'string' || !/^[a-z\d][a-z\d-]{0,38}$/i.test(login)) throw new BadRequestException();
    if (!this.config.setup) throw new ConflictException();
    const person = await findPerson(login);
    if (person === undefined) throw new BadGatewayException();
    if (person === null) throw new NotFoundException();
    const { userId } = await this.findYou(request);
    await this.prisma.$transaction(async (tx) => {
      await tx.operator.upsert({ where: { githubId: person.githubId }, create: person, update: { login: person.login } });
      await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: userId });
    });
  }

  @Delete(':githubId')
  @HttpCode(204)
  async remove(@Req() request: Request, @Param('githubId') githubId: string): Promise<void> {
    const you = await this.findYou(request);
    // Otherwise, one click could lock you out.
    if (githubId === you.githubId) throw new ConflictException();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.operator.deleteMany({ where: { githubId } });
      if (count === 0) throw new NotFoundException();
      await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: you.userId });
    });
  }

  private async findYou(request: Request): Promise<{ userId: string; githubId: string }> {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    const { userId, accountId } = await this.prisma.account.findFirstOrThrow({
      where: { userId: session!.user.id, providerId: 'github' },
    });
    return { userId, githubId: accountId };
  }
}
