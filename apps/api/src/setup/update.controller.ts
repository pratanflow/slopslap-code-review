import { ConflictException, Controller, Get, Header, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { PrismaService, saveSecurityEvent, type UpdateStatus, type UpdateStep } from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { Auth } from '../auth/auth.js';
import { AUTH } from '../auth/auth.token.js';
import { OPERATIONS_PATH } from '../operations/require-operator.js';

export interface SoftwareUpdateView {
  /** Null if the installer did not install Slopslap, so it cannot be updated here. */
  version: string | null;
  /** Null if this is the newest version. */
  release: { tag: string; name: string; notes: string } | null;
  /** The last update that the dashboard asked for. */
  progress: { status: UpdateStatus; step: UpdateStep | null } | null;
}

/** Shows new releases and asks the worker for an update (ADR 0023). */
@Controller(`${OPERATIONS_PATH}/update`)
export class UpdateController {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async show(): Promise<SoftwareUpdateView> {
    const saved = await this.prisma.softwareUpdate.findUnique({ where: { id: 1 } });
    if (!saved) return { version: null, release: null, progress: null };
    const { version, releaseTag: tag, releaseName, releaseNotes, status, step } = saved;
    return {
      version,
      release: tag ? { tag, name: releaseName ?? tag, notes: releaseNotes ?? '' } : null,
      progress: status && { status, step },
    };
  }

  /** Update to the newest release. The request has no parameters, so nobody can choose what is installed. */
  @Post()
  @HttpCode(202)
  async update(@Req() request: Request): Promise<void> {
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    await this.prisma.$transaction(async (tx) => {
      // The machine does one thing at a time.
      if (await tx.machineTask.count({ where: { status: 'running' } })) throw new ConflictException();
      const { count } = await tx.softwareUpdate.updateMany({
        where: { id: 1, releaseTag: { not: null }, OR: [{ status: null }, { status: { not: 'running' } }] },
        data: { requestedAt: new Date(), status: 'running', step: 'download' },
      });
      if (count === 0) throw new ConflictException();
      await saveSecurityEvent(tx, { action: 'configure', outcome: 'succeeded', actorId: session?.user.id });
    });
  }
}
