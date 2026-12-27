import type { FailureCategory, InferenceStage, PrismaClient, TraceOperation } from '@slopslap/backend';

/**
 * What happened during one UTC day, as numbers. It has no ID of a review, a repository, or a person, so it can stay
 * when they are deleted (NFR-OBS-002, NFR-OBS-005).
 */
export interface DayMetrics {
  /** By the day they ended. */
  reviews: { completed: number; partial: number; failed: number; cancelled: number };
  /** Without recoveries, which must not improve the completion rate (NFR-REL-005). */
  firstCompleted: number;
  firstEnded: number;
  /** Ended after more than one attempt. */
  retried: number;
  /** Ended, but nobody recorded how. Their failures and steps are missing here. */
  untraced: number;
  /** From the request to the publication, for completed reviews without recoveries (NFR-PERF-001). */
  durationsMs: number[];
  /** The same reviews if a push or another event led to them, measured from that event. */
  waitsMs: number[];
  /** From the last sign of an interrupted worker until another one continued (NFR-REL-007). */
  recoveriesMs: number[];
  steps: { operation: TraceOperation; succeeded: number; failed: number; cancelled: number; succeededMs: number }[];
  failures: { operation: TraceOperation; category: FailureCategory; count: number }[];
  /** What the models used, also for failed reviews (FR-EVAL-001). */
  usage: ModelUsage[];
}

export interface ModelUsage {
  stage: InferenceStage;
  requestedModel: string;
  /** Null for each value that nobody reported. */
  model: string;
  provider: string | null;
  promptVersion: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** Requests without a token count. The sums above leave them out. */
  uncounted: number;
  /** In US dollars, as OpenRouter charged it. */
  cost: number;
  /** Requests without a charge. That is not the same as free. */
  unpriced: number;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Measure the day that starts at this time. */
export async function measureDay(prisma: PrismaClient, day: Date): Promise<DayMetrics> {
  const end = new Date(day.getTime() + DAY_MS);
  // The columns have no time zone and hold UTC. As text, the values cannot be converted to the zone of the database.
  const [from, to] = [day.toISOString(), end.toISOString()];
  const [reviews, steps, failures, recoveries, usage] = await Promise.all([
    prisma.review.findMany({
      where: { finishedAt: { gte: day, lt: end } },
      select: {
        status: true,
        attempts: true,
        createdAt: true,
        finishedAt: true,
        recoversId: true,
        trace: { where: { operation: 'debounce' }, select: { startedAt: true } },
        _count: { select: { trace: true } },
      },
    }),
    prisma.$queryRaw<DayMetrics['steps']>`
      SELECT operation::text AS operation,
        count(*) FILTER (WHERE outcome = 'succeeded')::int AS succeeded,
        count(*) FILTER (WHERE outcome = 'failed')::int AS failed,
        count(*) FILTER (WHERE outcome = 'cancelled')::int AS cancelled,
        coalesce(sum(extract(epoch FROM "finishedAt" - "startedAt")) FILTER (WHERE outcome = 'succeeded') * 1000, 0)::float8
          AS "succeededMs"
      FROM "TraceEvent"
      WHERE "finishedAt" >= ${from}::timestamp AND "finishedAt" < ${to}::timestamp
      GROUP BY operation`,
    // An attempt fails because of one of its steps. Count it only if no step explains it.
    prisma.$queryRaw<DayMetrics['failures']>`
      SELECT e.operation::text AS operation, e.category::text AS category, count(*)::int AS count
      FROM "TraceEvent" e
      WHERE e.outcome = 'failed' AND e."finishedAt" >= ${from}::timestamp AND e."finishedAt" < ${to}::timestamp
        AND (e.operation <> 'attempt' OR e.category = 'interrupted' OR NOT EXISTS (
          SELECT 1 FROM "TraceEvent" s
          WHERE s."reviewId" = e."reviewId" AND s.attempt = e.attempt AND s.outcome = 'failed' AND s.operation <> 'attempt'
        ))
      GROUP BY e.operation, e.category`,
    prisma.$queryRaw<{ ms: number }[]>`
      SELECT (extract(epoch FROM next."finishedAt" - lost."finishedAt") * 1000)::float8 AS ms
      FROM "TraceEvent" lost
      JOIN "TraceEvent" next
        ON next."reviewId" = lost."reviewId" AND next.attempt = lost.attempt + 1 AND next.operation = 'queue'
      WHERE lost.operation = 'attempt' AND lost.category = 'interrupted'
        AND next."finishedAt" >= ${from}::timestamp AND next."finishedAt" < ${to}::timestamp`,
    prisma.$queryRaw<ModelUsage[]>`
      SELECT stage::text AS stage, "requestedModel", model, provider, "promptVersion",
        count(*)::int AS requests,
        coalesce(sum("inputTokens"), 0)::float8 AS "inputTokens",
        coalesce(sum("outputTokens"), 0)::float8 AS "outputTokens",
        count(*) FILTER (WHERE "inputTokens" IS NULL OR "outputTokens" IS NULL)::int AS uncounted,
        coalesce(sum(cost), 0)::float8 AS cost,
        count(*) FILTER (WHERE cost IS NULL)::int AS unpriced
      FROM "InferenceUsage"
      WHERE "createdAt" >= ${from}::timestamp AND "createdAt" < ${to}::timestamp
      GROUP BY stage, "requestedModel", model, provider, "promptVersion"`,
  ]);

  const count = (status: string) => reviews.filter((review) => review.status === status).length;
  const first = reviews.filter(({ recoversId }) => recoversId === null);
  const completed = first.filter(({ status }) => status === 'completed');
  return {
    reviews: {
      completed: count('completed'),
      partial: count('partial'),
      failed: count('failed'),
      cancelled: count('cancelled'),
    },
    firstCompleted: completed.length,
    firstEnded: first.filter(({ status }) => status !== 'cancelled').length,
    retried: reviews.filter(({ attempts }) => attempts > 1).length,
    // A review that was cancelled before a worker took it has nothing to record.
    untraced: reviews.filter(({ attempts, _count }) => attempts > 0 && _count.trace === 0).length,
    durationsMs: completed.map(({ createdAt, finishedAt }) => finishedAt!.getTime() - createdAt.getTime()),
    waitsMs: completed.flatMap(({ trace, finishedAt }) =>
      trace.map(({ startedAt }) => finishedAt!.getTime() - startedAt.getTime()),
    ),
    recoveriesMs: recoveries.map(({ ms }) => ms),
    steps,
    failures,
    usage,
  };
}

/** Add up several days. The order of the rows does not matter. */
export function mergeDays(days: DayMetrics[]): DayMetrics {
  const sum = (pick: (day: DayMetrics) => number) => days.reduce((total, day) => total + pick(day), 0);
  return {
    reviews: {
      completed: sum(({ reviews }) => reviews.completed),
      partial: sum(({ reviews }) => reviews.partial),
      failed: sum(({ reviews }) => reviews.failed),
      cancelled: sum(({ reviews }) => reviews.cancelled),
    },
    firstCompleted: sum((day) => day.firstCompleted),
    firstEnded: sum((day) => day.firstEnded),
    retried: sum((day) => day.retried),
    untraced: sum((day) => day.untraced),
    durationsMs: days.flatMap((day) => day.durationsMs),
    waitsMs: days.flatMap((day) => day.waitsMs),
    recoveriesMs: days.flatMap((day) => day.recoveriesMs),
    steps: addRows(days.flatMap((day) => day.steps)),
    failures: addRows(days.flatMap((day) => day.failures)),
    usage: addRows(days.flatMap((day) => day.usage)),
  };
}

/** Add the numbers of the rows whose other values are the same. */
function addRows<Row extends object>(rows: Row[]): Row[] {
  const sums = new Map<string, Record<string, string | number | null>>();
  for (const row of rows) {
    const entries: [string, string | number | null][] = Object.entries(row);
    // The database and JSON may order the fields differently.
    const labels = entries.filter(([, value]) => typeof value !== 'number').sort(([a], [b]) => a.localeCompare(b));
    const key = JSON.stringify(labels);
    const sum = sums.get(key);
    if (!sum) sums.set(key, Object.fromEntries(entries));
    else for (const [name, value] of entries) if (typeof value === 'number') sum[name] = (sum[name] as number) + value;
  }
  return [...sums.values()] as Row[];
}

/** The smallest value that at least this share of the values does not exceed. Null without values. */
export function percentile(values: number[], share: number): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil(share * sorted.length) - 1] ?? null;
}
