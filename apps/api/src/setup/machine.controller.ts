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
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CONFIG,
  isDomain,
  type MachineTaskKind,
  type MachineTaskStep,
  type Prisma,
  PrismaService,
  readInstallation,
  saveSecurityEvent,
  type UpdateStatus,
  updateInstallation,
} from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import { AUTH_PATH, type Auth } from '../auth/auth.js';
import { AUTH } from '../auth/auth.token.js';
import { type Config, describeDomain } from '../config/config.js';
import { OPERATIONS_PATH } from '../operations/require-operator.js';
import { findAppPage } from './github-pages.js';
import { hasAddress } from './has-address.js';

/** The worker reports every few seconds. */
const MAX_SILENCE_MS = 60 * 1000;

export interface MachineView {
  /** False if the installer did not install Slopslap, so nothing can be changed here. */
  isManaged: boolean;
  version: string | null;
  isWorkerRunning: boolean;
  diskFreeBytes: number | null;
  /** The usual address, which always works on the machine itself. */
  localUrl: string;
  domain: string | null;
  /** What GitHub needs to know before anybody can sign in at the domain. */
  callbackUrl: string | null;
  backups: Prisma.JsonValue;
  backupHour: number | null;
  logs: Prisma.JsonValue;
  task: {
    kind: MachineTaskKind;
    domain: string | null;
    status: UpdateStatus;
    step: MachineTaskStep | null;
    detail: string | null;
  } | null;
}

/** Shows the machine, and asks the worker for changes to it (ADR 0024). */
@Controller(`${OPERATIONS_PATH}/machine`)
export class MachineController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(AUTH) private readonly auth: Auth,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async show(): Promise<MachineView> {
    const [machine, task, update, installation] = await Promise.all([
      this.prisma.machine.findUnique({ where: { id: 1 } }),
      this.prisma.machineTask.findUnique({ where: { id: 1 } }),
      this.prisma.softwareUpdate.findUnique({ where: { id: 1 } }),
      readInstallation(this.prisma),
    ]);
    const { domain, webUrl } = this.config;
    return {
      isManaged: machine !== null,
      version: update?.version ?? null,
      isWorkerRunning: machine !== null && Date.now() - machine.seenAt.getTime() < MAX_SILENCE_MS,
      diskFreeBytes: machine && Number(machine.diskFreeBytes),
      localUrl: webUrl,
      domain: domain?.name ?? null,
      callbackUrl: domain && `${domain.apiUrl}${AUTH_PATH}/callback/github`,
      backups: machine?.backups ?? [],
      backupHour: installation?.backupHour ?? null,
      logs: machine?.logs ?? null,
      task: task && {
        kind: task.kind,
        domain: task.domain,
        status: task.status,
        step: task.step,
        detail: task.detail,
      },
    };
  }

  /** Separate from the rest, because it waits for GitHub. */
  @Get('github-app')
  @Header('Cache-Control', 'no-store')
  async showApp(): Promise<{ page: string | null }> {
    return { page: await findAppPage(this.config) };
  }

  /** Use a domain, another one, or none. */
  @Put('domain')
  @HttpCode(202)
  async changeDomain(@Req() request: Request, @Body() body?: { domain?: unknown }): Promise<void> {
    const domain = body?.domain ?? null;
    if (domain !== null) {
      if (typeof domain !== 'string' || !isDomain(domain)) throw new BadRequestException();
      // The machine would find out as well, but only after it has asked for a certificate, which is limited.
      if (!(await hasAddress(describeDomain(domain).name))) throw new UnprocessableEntityException();
    }
    await this.start(request, 'domain', domain);
  }

  @Post('backups')
  @HttpCode(202)
  async backUp(@Req() request: Request): Promise<void> {
    await this.start(request, 'backup');
  }

  /** Save a backup every day at this hour (UTC), or never. */
  @Put('backups/schedule')
  @HttpCode(204)
  async schedule(@Req() request: Request, @Body() body?: { hour?: unknown }): Promise<void> {
    const hour = body?.hour;
    const isHour = typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour < 24;
    if (hour !== null && !isHour) throw new BadRequestException();
    await updateInstallation(this.prisma, { backupHour: hour });
    await this.audit(this.prisma, request);
  }

  @Post('restart')
  @HttpCode(202)
  async restart(@Req() request: Request): Promise<void> {
    await this.start(request, 'restart');
  }

  @Post('logs')
  @HttpCode(202)
  async readLogs(@Req() request: Request): Promise<void> {
    await this.start(request, 'logs');
  }

  /** Leave a task for the worker, unless the machine has something to do already. */
  private async start(request: Request, kind: MachineTaskKind, domain: string | null = null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const isManaged = await tx.machine.count();
      const isUpdating = await tx.softwareUpdate.count({ where: { status: 'running' } });
      if (!isManaged || isUpdating) throw new ConflictException();
      const task = { kind, domain, requestedAt: new Date(), status: 'running', step: 'prepare', detail: null } as const;
      // Two operators can ask at the same time, so the condition is part of the change.
      await tx.machineTask.createMany({ data: { id: 1, kind, status: 'finished' }, skipDuplicates: true });
      const { count } = await tx.machineTask.updateMany({ where: { id: 1, status: { not: 'running' } }, data: task });
      if (count === 0) throw new ConflictException();
      await this.audit(tx, request);
    });
  }

  private async audit(tx: Prisma.TransactionClient, request: Request): Promise<void> {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: session?.user.id });
  }
}
