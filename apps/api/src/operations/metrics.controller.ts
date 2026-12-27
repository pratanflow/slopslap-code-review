import { BadRequestException, Controller, Get, Header, Query } from '@nestjs/common';
import { DAY_MS, type DayMetrics, mergeDays, percentile } from './day-metrics.js';
import { MAX_DAYS, MetricDays } from './metric-days.js';
import { PullRequestMetrics } from './pull-request-metrics.js';
import { OPERATIONS_PATH } from './require-operator.js';

/** An interrupted review must continue within this time (NFR-REL-007). */
const RECOVERY_TARGET_MS = 300 * 1000;

/** Shows operators how Slopslap and its models perform (FR-DASH-004). configureApp lets only operators reach it. */
@Controller(OPERATIONS_PATH)
export class MetricsController {
  constructor(
    private readonly days: MetricDays,
    private readonly pullRequests: PullRequestMetrics,
  ) {}

  @Get('metrics')
  @Header('Cache-Control', 'no-store')
  async show(@Query('days') days: unknown) {
    const measured = await this.days.read(new Date(), readDays(days));
    const total = mergeDays(measured.flatMap(({ metrics }) => metrics ?? []));
    const { reviews, retried, untraced, firstCompleted, firstEnded, failures, usage } = total;
    return {
      days: measured.map(({ day, metrics }) => ({
        day: day.toISOString().slice(0, 10),
        /** Null if Slopslap had no review yet, which is not the same as a day without reviews. */
        reviews: metrics?.reviews ?? null,
      })),
      reviews,
      retried,
      untraced,
      /** Null if no review can be measured, here and below. */
      completionRate: firstEnded > 0 ? firstCompleted / firstEnded : null,
      latency: describe(total.durationsMs),
      wait: describe(total.waitsMs),
      recovery: { ...describe(total.recoveriesMs), late: total.recoveriesMs.filter((ms) => ms > RECOVERY_TARGET_MS).length },
      steps: total.steps.map(presentStep),
      failures: failures.toSorted((a, b) => b.count - a.count),
      usage: usage.toSorted((a, b) => b.cost - a.cost),
    };
  }

  @Get('pull-requests')
  @Header('Cache-Control', 'no-store')
  async listPullRequests(@Query('days') days: unknown) {
    return { pullRequests: await this.pullRequests.list(new Date(Date.now() - readDays(days) * DAY_MS)) };
  }
}

function readDays(value: unknown): number {
  const days = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 0;
  if (days < 1 || days > MAX_DAYS) throw new BadRequestException(`days must be between 1 and ${MAX_DAYS}.`);
  return days;
}

/** The size of the sample shows how much the percentiles mean. */
function describe(values: number[]) {
  return { count: values.length, p50Ms: percentile(values, 0.5), p95Ms: percentile(values, 0.95) };
}

function presentStep({ succeededMs, ...step }: DayMetrics['steps'][number]) {
  return { ...step, averageMs: step.succeeded > 0 ? succeededMs / step.succeeded : null };
}
