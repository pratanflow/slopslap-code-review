import { readdir, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  CONFIG,
  describeError,
  type Machine,
  type MachineTask,
  MachineTaskStep,
  PrismaService,
  readInstallation,
  UpdateStatus,
} from '@slopslap/backend';
import type { WorkerBaseConfig } from '../config/config.js';
import { ignoreMissing, isServiceBusy, readRequest, readText, requestWork } from './machine-service.js';

const INTERVAL_MS = 2 * 1000;
/** systemd notices a request at once. After this time, it does not watch for them. */
const UNNOTICED_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MAX_LOG_LENGTH = 60_000;
const MAX_DETAIL_LENGTH = 500;

type Progress = Pick<MachineTask, 'status' | 'step' | 'detail'>;

/**
 * Tells the dashboard about the machine, passes its tasks on to the service of the machine, and starts the daily backup
 * (ADR 0025). The file "task-state" has the progress.
 */
@Injectable()
export class MachineTasks implements OnApplicationShutdown {
  private readonly logger = new Logger(MachineTasks.name);
  private readonly stopped = new AbortController();
  private running: Promise<void> | undefined;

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
  async step(now = new Date()): Promise<void> {
    const machine = await this.describe(now);
    await this.startDailyBackup(machine, now);
    const task = await this.prisma.machineTask.findUnique({ where: { id: 1 } });
    if (task?.status !== 'running') return;
    if (task.requestedAt) return this.passOn(task);
    const progress = await this.readProgress();
    if (progress.status === 'finished' && task.kind === 'logs') await this.saveLogs(now);
    if (progress.status !== task.status || progress.step !== task.step) {
      await this.prisma.machineTask.updateMany({ where: { id: 1, requestedAt: null }, data: progress });
    }
  }

  private async repeat(): Promise<void> {
    const { signal } = this.stopped;
    while (!signal.aborted) {
      try {
        await this.step();
      } catch (error) {
        if (signal.aborted) return;
        this.logger.error({ operation: 'manage the machine', outcome: 'failed', ...describeError(error) });
      }
      await setTimeout(INTERVAL_MS, undefined, { signal }).catch(() => undefined);
    }
  }

  private async describe(now: Date): Promise<Machine> {
    const { bavail, bsize } = await statfs(this.directory);
    const data = { seenAt: now, diskFreeBytes: BigInt(bavail) * BigInt(bsize), backups: await this.listBackups() };
    return this.prisma.machine.upsert({ where: { id: 1 }, create: data, update: data });
  }

  private async listBackups(): Promise<{ name: string; size: number; createdAt: string }[]> {
    const directory = join(this.directory, '..', 'backups');
    const names = ((await readdir(directory).catch(ignoreMissing)) ?? []).filter((name) => name.endsWith('.backup'));
    const files = await Promise.all(
      names.map(async (name) => {
        const file = await stat(join(directory, name)).catch(ignoreMissing);
        return file && { name, size: file.size, createdAt: file.mtime.toISOString() };
      }),
    );
    return files.filter((file) => file !== undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Start a backup if none was saved since the last time that the operator chose. This also catches up after a pause. */
  private async startDailyBackup({ backups, backupTriedAt }: Machine, now: Date): Promise<void> {
    const hour = (await readInstallation(this.prisma))?.backupHour ?? null;
    if (hour === null) return;
    const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS + hour * HOUR_MS;
    const due = today <= now.getTime() ? today : today - DAY_MS;
    const [newest] = backups as { createdAt: string }[];
    if (Math.max(Date.parse(newest?.createdAt ?? '') || 0, backupTriedAt?.getTime() ?? 0) >= due) return;
    await this.prisma.$transaction(async (tx) => {
      if (await tx.softwareUpdate.count({ where: { status: 'running' } })) return;
      const task = { kind: 'backup', requestedAt: now, status: 'running', step: 'prepare', domain: null, detail: null } as const;
      await tx.machineTask.createMany({ data: { id: 1, kind: 'backup', status: 'finished' }, skipDuplicates: true });
      const { count } = await tx.machineTask.updateMany({ where: { id: 1, status: { not: 'running' } }, data: task });
      if (count > 0) await tx.machine.update({ where: { id: 1 }, data: { backupTriedAt: now } });
    });
  }

  private async passOn({ kind, domain }: MachineTask): Promise<void> {
    // The result of the last task must not look like the one of this task.
    await writeFile(this.path('task-state'), 'running prepare\n');
    await rm(this.path('detail'), { force: true });
    if (!(await requestWork(this.directory, domain ? `${kind} ${domain}` : kind))) return;
    await this.prisma.machineTask.update({ where: { id: 1 }, data: { requestedAt: null } });
  }

  private async readProgress(): Promise<Progress> {
    const request = await readRequest(this.directory);
    if (request?.task) {
      const isWaiting = request.ageMs < UNNOTICED_MS || (await isServiceBusy());
      if (isWaiting) return { status: 'running', step: 'prepare', detail: null };
      await rm(this.path('request'), { force: true });
      return this.interrupt();
    }
    const progress = await this.readState();
    if (progress.status !== 'running' || (await isServiceBusy())) return progress;
    // It may have ended between the two questions.
    const last = await this.readState();
    return last.status === 'running' ? this.interrupt() : last;
  }

  private async readState(): Promise<Progress> {
    const [status, step] = (await readText(this.directory, 'task-state')).trim().split(' ');
    const detail = (await readText(this.directory, 'detail')).trim().slice(0, MAX_DETAIL_LENGTH);
    return {
      status: Object.values(UpdateStatus).find((name) => name === status) ?? 'running',
      step: Object.values(MachineTaskStep).find((name) => name === step) ?? null,
      detail: detail || null,
    };
  }

  private async interrupt(): Promise<Progress> {
    await writeFile(this.path('task-state'), 'failed interrupted\n');
    return { status: 'failed', step: 'interrupted', detail: null };
  }

  private async saveLogs(now: Date): Promise<void> {
    const [api, worker, proxy] = await Promise.all(
      ['api', 'worker', 'proxy'].map(async (name) => {
        const text = await readText(this.directory, `logs-${name}`);
        await rm(this.path(`logs-${name}`), { force: true });
        // PostgreSQL cannot store this character.
        return text.replaceAll('\0', '').slice(-MAX_LOG_LENGTH);
      }),
    );
    await this.prisma.machine.update({ where: { id: 1 }, data: { logs: { readAt: now.toISOString(), api, worker, proxy } } });
  }

  private get directory(): string {
    return this.config.updates!.directory;
  }

  private path(name: string): string {
    return join(this.directory, name);
  }
}
