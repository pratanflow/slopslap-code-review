import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { describeError, PrismaService } from '@slopslap/backend';
import { DAY_MS } from './day-metrics.js';

const INTERVAL_MS = 60 * 1000;
export const TRACE_RETENTION_MS = 14 * DAY_MS;
export const METRIC_RETENTION_MS = 90 * DAY_MS;
export const AUDIT_RETENTION_MS = 90 * DAY_MS;

/** Whether the numbers of the day that starts at this time must be deleted. */
export function isDayExpired(day: Date, now: Date): boolean {
  return now.getTime() - (day.getTime() + DAY_MS) >= METRIC_RETENTION_MS;
}

/** Deletes operational records at the end of their time (NFR-OBS-005). Several API processes can safely run it. */
@Injectable()
export class ExpiredRecords implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ExpiredRecords.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // Do not wait for the first run: the API must start even while the database is unavailable.
    void this.run();
    this.timer = setInterval(() => void this.run(), INTERVAL_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async deleteExpired(now: Date): Promise<void> {
    const before = (retentionMs: number) => new Date(now.getTime() - retentionMs);
    const [traces, metrics, audit] = [TRACE_RETENTION_MS, METRIC_RETENTION_MS, AUDIT_RETENTION_MS].map(before) as [Date, Date, Date];
    await Promise.all([
      // The numbers of a day come from its traces, so save them first. That can only be late after a long outage.
      this.prisma.$executeRaw`
        DELETE FROM "TraceEvent" e
        WHERE e."finishedAt" <= ${traces.toISOString()}::timestamp
          AND (e."finishedAt" <= ${metrics.toISOString()}::timestamp
            OR EXISTS (SELECT 1 FROM "MetricDay" d WHERE d.day = e."finishedAt"::date))`,
      // An alert repeats a step of a trace, so it does not outlive it.
      this.prisma.alert.deleteMany({ where: { occurredAt: { lte: traces } } }),
      // The time counts from the end of the day and of the minute.
      this.prisma.metricDay.deleteMany({ where: { day: { lte: new Date(metrics.getTime() - DAY_MS) } } }),
      this.prisma.availabilityCheck.deleteMany({ where: { minute: { lte: new Date(metrics.getTime() - 60 * 1000) } } }),
      this.prisma.auditEvent.deleteMany({ where: { occurredAt: { lte: audit } } }),
    ]);
  }

  private async run(): Promise<void> {
    try {
      await this.deleteExpired(new Date());
    } catch (error) {
      // The next run tries again.
      this.logger.warn({ operation: 'delete expired records', outcome: 'failed', ...describeError(error) });
    }
  }
}
