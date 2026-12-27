import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { describeError, type Prisma, PrismaService } from '@slopslap/backend';
import { isDayExpired } from './expired-records.js';
import { DAY_MS, type DayMetrics, measureDay } from './day-metrics.js';

const INTERVAL_MS = 10 * 60 * 1000;
/** Some records arrive shortly after the event, such as that a worker stopped. */
const SETTLING_MS = 60 * 60 * 1000;
export const MAX_DAYS = 90;

const startOfDay = (time: Date | number) => new Date(Math.floor(Number(time) / DAY_MS) * DAY_MS);

/**
 * Saves the numbers of each finished day, so they outlive the traces and the repositories that they come from
 * (NFR-OBS-002). Several API processes can safely run it at once.
 */
@Injectable()
export class MetricDays implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MetricDays.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // Not at once: after a break, the API first records which workers stopped.
    this.timer = setInterval(() => void this.run(), INTERVAL_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** Save the finished days that are missing. A saved day never changes, so nothing counts twice (FR-EVAL-001). */
  async close(now: Date): Promise<void> {
    const end = startOfDay(now.getTime() - SETTLING_MS);
    for (const { day, saved } of await this.list(new Date(end.getTime() - MAX_DAYS * DAY_MS), end)) {
      // An expired day must not come back, least of all without its deleted traces.
      if (saved !== null || isDayExpired(day, now)) continue;
      const data = (await measureDay(this.prisma, day)) as unknown as Prisma.InputJsonValue;
      await this.prisma.metricDay.createMany({ data: { day, data }, skipDuplicates: true });
    }
  }

  /** Read the last days up to now, oldest first. Days before Slopslap had a review have no numbers. */
  async read(now: Date, count: number): Promise<{ day: Date; metrics: DayMetrics | null }[]> {
    const end = new Date(startOfDay(now).getTime() + DAY_MS);
    const start = new Date(end.getTime() - count * DAY_MS);
    const known = new Map((await this.list(start, end)).map(({ day, saved }) => [day.getTime(), saved]));
    const days = Array.from({ length: count }, (_, index) => new Date(start.getTime() + index * DAY_MS));
    return Promise.all(
      days.map(async (day) => {
        const saved = known.get(day.getTime());
        if (saved === undefined) return { day, metrics: null };
        return { day, metrics: saved ?? (await measureDay(this.prisma, day)) };
      }),
    );
  }

  /** List the days with a possible review, and their saved numbers if they have some. */
  private async list(start: Date, end: Date): Promise<{ day: Date; saved: DayMetrics | null }[]> {
    const [rows, oldestRow, oldestReview] = await Promise.all([
      this.prisma.metricDay.findMany({ where: { day: { gte: start, lt: end } } }),
      this.prisma.metricDay.findFirst({ orderBy: { day: 'asc' } }),
      this.prisma.review.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    ]);
    const known = [oldestRow?.day, oldestReview?.createdAt].filter((time) => time !== undefined).map(Number);
    if (known.length === 0) return [];
    const saved = new Map(rows.map(({ day, data }) => [day.getTime(), data as unknown as DayMetrics]));
    const days = [];
    const first = Math.max(start.getTime(), startOfDay(Math.min(...known)).getTime());
    for (let time = first; time < end.getTime(); time += DAY_MS) {
      days.push({ day: new Date(time), saved: saved.get(time) ?? null });
    }
    return days;
  }

  private async run(): Promise<void> {
    try {
      await this.close(new Date());
    } catch (error) {
      // The next run tries again.
      this.logger.warn({ operation: 'save metrics', outcome: 'failed', ...describeError(error) });
    }
  }
}
