import { execFile } from 'node:child_process';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { CONFIG, describeError, PrismaService, UpdateStatus, UpdateStep } from '@slopslap/backend';
import type { WorkerBaseConfig } from '../config/config.js';
import { findRelease } from './find-release.js';

const INTERVAL_MS = 3 * 1000;
const RELEASE_INTERVAL_MS = 60 * 60 * 1000;
/** systemd notices a request at once. After this time, it does not watch for them. */
const UNNOTICED_MS = 60 * 1000;

interface Progress {
  status: UpdateStatus | null;
  step: UpdateStep | null;
}

/**
 * Tells the dashboard about new releases, and passes its request for an update on to a service of the machine
 * (ADR 0023). The worker cannot update Slopslap itself, because the update replaces the worker. The two share a
 * directory: the file "request" asks for the update, and the file "state" has its progress. deploy/linux/slopslap.sh
 * has the other side.
 */
@Injectable()
export class SoftwareUpdates implements OnApplicationShutdown {
  private readonly logger = new Logger(SoftwareUpdates.name);
  private readonly stopped = new AbortController();
  private running: Promise<void> | undefined;
  private releaseDueAt = 0;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerBaseConfig,
    private readonly prisma: PrismaService,
  ) {}

  start(): void {
    if (this.config.updates) this.running ??= this.repeat();
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped.abort();
    await this.running;
  }

  /** Do everything that is due. */
  async step(): Promise<void> {
    const { version } = this.config.updates!;
    let saved = await this.prisma.softwareUpdate.findUnique({ where: { id: 1 } });
    if (saved?.version !== version) {
      // The release that the previous version found may be this one.
      const data = { version, releaseTag: null, releaseName: null, releaseNotes: null };
      saved = await this.prisma.softwareUpdate.upsert({ where: { id: 1 }, create: data, update: data });
    }
    if (saved.requestedAt) {
      // It is empty, so the dashboard cannot choose what is installed.
      await writeFile(this.path('request'), '');
      await this.prisma.softwareUpdate.update({ where: { id: 1 }, data: { requestedAt: null } });
    }
    const progress = await this.readProgress();
    if (progress.status !== saved.status || progress.step !== saved.step) {
      // Not if the operator has asked for another update meanwhile.
      await this.prisma.softwareUpdate.updateMany({ where: { id: 1, requestedAt: null }, data: progress });
    }
    if (Date.now() >= this.releaseDueAt) await this.checkRelease(version);
  }

  private async repeat(): Promise<void> {
    const { signal } = this.stopped;
    while (!signal.aborted) {
      try {
        await this.step();
      } catch (error) {
        if (signal.aborted) return;
        this.logger.error({ operation: 'update Slopslap', outcome: 'failed', ...describeError(error) });
      }
      await setTimeout(INTERVAL_MS, undefined, { signal }).catch(() => undefined);
    }
  }

  private async checkRelease(version: string): Promise<void> {
    // First, so that a failure also waits. GitHub allows few requests without a sign-in.
    this.releaseDueAt = Date.now() + RELEASE_INTERVAL_MS;
    const release = await findRelease(version, this.stopped.signal);
    await this.prisma.softwareUpdate.update({
      where: { id: 1 },
      data: {
        releaseTag: release?.tag ?? null,
        releaseName: release?.name ?? null,
        releaseNotes: release?.notes ?? null,
      },
    });
  }

  private async readProgress(): Promise<Progress> {
    const requestedAt = await stat(this.path('request')).then(({ mtimeMs }) => mtimeMs, ignoreMissing);
    if (requestedAt !== undefined) {
      if (Date.now() - requestedAt < UNNOTICED_MS) return { status: 'running', step: 'download' };
      await rm(this.path('request'), { force: true });
      return this.interrupt();
    }
    const progress = await this.readState();
    if (progress.status !== 'running' || (await isUpdating())) return progress;
    // It may have ended between the two questions.
    const last = await this.readState();
    return last.status === 'running' ? this.interrupt() : last;
  }

  private async readState(): Promise<Progress> {
    const text = (await readFile(this.path('state'), 'utf8').catch(ignoreMissing)) ?? '';
    const [status, step] = text.trim().split(' ');
    return {
      status: Object.values(UpdateStatus).find((name) => name === status) ?? null,
      step: Object.values(UpdateStep).find((name) => name === step) ?? null,
    };
  }

  private async interrupt(): Promise<Progress> {
    await writeFile(this.path('state'), 'failed interrupted\n');
    return { status: 'failed', step: 'interrupted' };
  }

  private path(name: 'request' | 'state'): string {
    return join(this.config.updates!.directory, name);
  }
}

function ignoreMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== 'ENOENT') throw error;
}

/** Whether the service that updates Slopslap runs. systemd calls it "activating" until it has finished. */
function isUpdating(): Promise<boolean> {
  return new Promise((resolve) => {
    // It also reports the other states with an exit code.
    execFile('systemctl', ['is-active', 'slopslap-update.service'], (_, output) =>
      resolve(output.trim() === 'activating'),
    );
  });
}
