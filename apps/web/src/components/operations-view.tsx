import { ChevronRight, CircleCheck } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import MetricCard, { Metric, MetricGroup } from '@/components/kokonutui/metric-card';
import UptimeCard from '@/components/kokonutui/uptime-card';
import { OUTCOMES } from '@/components/overview-view';
import { Time, toneOf } from '@/components/review-status';
import {
  type Availability,
  CATEGORIES,
  describeCost,
  describeStepMs,
  type FailedReview,
  type Metrics,
  OPERATIONS,
  type Operations,
  type PullRequestMetrics,
} from '@/lib/operations';
import { describeRate } from '@/lib/overview';
import { count, describeMs } from '@/lib/reports';

const describeStep = (ms: number) => describeStepMs(ms) ?? describeMs(ms);
const format = (value: number) => value.toLocaleString('en');
const ORDER = Object.keys(OPERATIONS);
const SHOWN_FAILURES = 5;

export type OperationsPart = 'performance' | 'failures' | 'usage';

interface Props {
  operations: Operations;
  part: OperationsPart;
}

/** Shows how Slopslap performs. It names no repository, because operators have no access to them (FR-DASH-004). */
export function OperationsView({ operations, part }: Props) {
  if (operations.metrics.days.every((day) => day.reviews === null)) {
    return (
      <Panel className="p-4 text-sm text-zinc-600">
        Slopslap has not reviewed anything yet. The numbers appear here after the first review.
      </Panel>
    );
  }
  const Part = { performance: Performance, failures: Failures, usage: Usage }[part];
  return <Part operations={operations} />;
}

function Performance({ operations: { metrics, availability } }: { operations: Operations }) {
  const { reviews, days, untraced } = metrics;
  const finished = reviews.completed + reviews.partial + reviews.failed + reviews.cancelled;
  return (
    <div className="flex flex-col gap-4">
      {untraced > 0 && (
        <InlineAlert tone="warning" title={`${count(untraced, 'review')} left no trace`}>
          What went wrong in them, and how long their steps took, is missing here.
        </InlineAlert>
      )}
      <Numbers metrics={metrics} finished={finished} />
      <UptimeCard
        title="Finished reviews per day (UTC)"
        unit="review"
        series={OUTCOMES.map(({ label, className }) => ({ label, className }))}
        days={days.map(({ day, reviews: ended }) => ({
          date: day,
          counts: ended && OUTCOMES.map(({ id }) => ended[id]),
        }))}
      />
      <AvailabilityCard availability={availability} />
    </div>
  );
}

function Failures({ operations: { metrics, failedReviews } }: { operations: Operations }) {
  return (
    <div className="flex flex-col gap-8">
      <Section title="Reviews with a failure" text="The last ones in which a step failed. Many of them succeeded on a later attempt.">
        <FailedReviews reviews={failedReviews} />
      </Section>

      <Section title="Reasons" text="Every failed step counts, also if a later attempt succeeded.">
        {metrics.failures.length === 0 ? (
          <Nothing>No step failed in this period.</Nothing>
        ) : (
          <Table head={['Step', 'Reason', 'Failures']}>
            {metrics.failures.map(({ operation, category, count: total }) => (
              <tr key={operation + category}>
                <td>{OPERATIONS[operation]}</td>
                <td>{CATEGORIES[category]}</td>
                <td>{format(total)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title="Steps" text="How long each step of a review takes.">
        {metrics.steps.length === 0 ? (
          <Nothing>No step was recorded in this period.</Nothing>
        ) : (
          <Table head={['Step', 'Succeeded', 'Failed', 'Cancelled', 'Average time']}>
            {metrics.steps
              .toSorted((a, b) => ORDER.indexOf(a.operation) - ORDER.indexOf(b.operation))
              .map(({ operation, succeeded, failed, cancelled, averageMs }) => (
                <tr key={operation}>
                  <td>{OPERATIONS[operation]}</td>
                  <td>{format(succeeded)}</td>
                  <td>{format(failed)}</td>
                  <td>{format(cancelled)}</td>
                  <td>{averageMs === null ? '–' : describeStep(averageMs)}</td>
                </tr>
              ))}
          </Table>
        )}
      </Section>
    </div>
  );
}

function Usage({ operations: { metrics, pullRequests } }: { operations: Operations }) {
  const { usage } = metrics;
  return (
    <div className="flex flex-col gap-8">
      <Section title="Models" text="Tokens and charges as reported, also for reviews that failed. Installed AI tools report no charge.">
        {usage.length === 0 ? (
          <Nothing>No model was asked in this period.</Nothing>
        ) : (
          <Table head={['Model', 'Requests', 'Input', 'Output', 'Cost']}>
            {usage.map((row) => (
              <tr key={JSON.stringify([row.stage, row.requestedModel, row.model, row.provider, row.promptVersion])}>
                <td>
                  <span className="break-all">{row.model}</span>
                  <Detail>
                    {OPERATIONS[row.stage]} · {row.provider ?? 'unknown provider'} · {row.promptVersion ?? 'unknown prompt'}
                  </Detail>
                  {row.model !== row.requestedModel && <Detail>Asked for {row.requestedModel}</Detail>}
                </td>
                <td>{format(row.requests)}</td>
                <td>{format(row.inputTokens)}</td>
                <td>
                  {format(row.outputTokens)}
                  {row.uncounted > 0 && <Detail>{format(row.uncounted)} not counted</Detail>}
                </td>
                <td>
                  {row.unpriced === row.requests ? 'Unknown' : describeCost(row.cost)}
                  {row.unpriced > 0 && row.unpriced < row.requests && <Detail>{format(row.unpriced)} without a price</Detail>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section
       
        title="Pull requests"
        text="The last 50 with a review in this period. The numbers cover all of their reviews. Only their ID in Slopslap is shown."
      >
        {pullRequests.length === 0 ? <Nothing>No pull request had a review in this period.</Nothing> : <PullRequests rows={pullRequests} />}
      </Section>
    </div>
  );
}

function Numbers({ metrics, finished }: { metrics: Metrics; finished: number }) {
  const { completionRate, latency, wait, recovery, usage, retried } = metrics;
  const requests = usage.reduce((total, row) => total + row.requests, 0);
  const unpriced = usage.reduce((total, row) => total + row.unpriced, 0);
  const cost = usage.reduce((total, row) => total + row.cost, 0);
  const show = (ms: number | null) => (ms === null ? null : describeMs(ms));
  return (
    <MetricGroup className="sm:grid-cols-2 xl:grid-cols-4">
      <Metric
        label="Completion rate"
        value={completionRate === null ? null : describeRate(completionRate)}
        note={`Target: at least 99%. ${count(finished, 'review')} ended, ${retried} of them after a retry.`}
      />
      <Metric
        label="Review time (P95)"
        value={show(latency.p95Ms)}
        note={
          latency.count === 0
            ? 'No review was completed.'
            : `${count(latency.count, 'completed review')} of any size. Median: ${show(latency.p50Ms)}.` +
              (wait.count > 0 ? ` From the push: P95 ${show(wait.p95Ms)}.` : '')
        }
      />
      <Metric
        label="Recovery time (P95)"
        value={show(recovery.p95Ms)}
        note={
          recovery.count === 0
            ? 'No interrupted review continued in this period.'
            : `${count(recovery.count, 'interrupted review')} continued, ${recovery.late} later than the target of 5 min.`
        }
      />
      <Metric
        label="Cost of the models"
        value={requests === 0 || unpriced === requests ? null : describeCost(cost)}
        note={`${count(requests, 'request')}, as charged by OpenRouter.${unpriced > 0 ? ` ${unpriced} without a price.` : ''}`}
      />
    </MetricGroup>
  );
}

function AvailabilityCard({ availability }: { availability: Availability }) {
  const { since, available, unavailable, unobserved, isOnTarget } = availability;
  const observed = available + unavailable;
  if (since === null || observed === 0) {
    const note = 'The worker measures it once a minute if API_URL is set in its settings.';
    return <MetricCard label="Availability this month" value={null} note={note} />;
  }
  const verdict =
    isOnTarget === null ? 'Too many minutes were not checked to tell.' : isOnTarget ? 'On target.' : 'The target is missed.';
  return (
    <MetricCard
      label="Availability this month"
      value={describeRate(available / observed)}
      note={
        <>
          Target: at least 99.5%. {verdict} Measured since <Time value={since} />.
        </>
      }
      parts={[
        { label: 'Minutes available', value: available, className: 'bg-emerald-500' },
        { label: 'Minutes unavailable', value: unavailable, className: 'bg-rose-500' },
        { label: 'Minutes not checked', value: unobserved, className: 'bg-zinc-300' },
      ]}
    />
  );
}

function FailedReviews({ reviews }: { reviews: FailedReview[] }) {
  if (reviews.length === 0) return <Nothing>No failure was recorded.</Nothing>;
  return (
    <Panel>
      <FailureList reviews={reviews.slice(0, SHOWN_FAILURES)} />
      {reviews.length > SHOWN_FAILURES && (
        <details className="border-t border-black/[0.06] text-sm">
          <summary className="cursor-pointer px-4 py-3 text-zinc-600 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset">
            Show {reviews.length - SHOWN_FAILURES} more
          </summary>
          <FailureList reviews={reviews.slice(SHOWN_FAILURES)} />
        </details>
      )}
    </Panel>
  );
}

function FailureList({ reviews }: { reviews: FailedReview[] }) {
  return (
    <ul className="p-1.5">
      {reviews.map(({ id, status, failure }) => (
        <li key={id}>
          <Link
            href={`/operations/reviews/${id}`}
            className="group flex items-center gap-3 rounded-xl px-3 py-3 outline-none transition-colors duration-150 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <StatusMark tone={toneOf({ status, isPublishing: false })} />
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium">
                {OPERATIONS[failure.operation]}: {CATEGORIES[failure.category ?? 'unexpected']}
              </span>
              <span className="mt-0.5 block text-[13px] text-zinc-600">
                <Time value={failure.finishedAt} /> · attempt {failure.attempt} · {describeEnd(status)} ·{' '}
                <code className="font-mono text-[12px]">{id.slice(0, 8)}</code>
              </span>
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-zinc-400 transition-transform duration-150 group-hover:translate-x-0.5"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function describeEnd(status: FailedReview['status']): string {
  return {
    queued: 'waiting for the next attempt',
    running: 'still running',
    completed: 'completed in the end',
    partial: 'ended incomplete',
    failed: 'failed in the end',
    cancelled: 'cancelled',
  }[status];
}

function PullRequests({ rows }: { rows: PullRequestMetrics[] }) {
  return (
    <Table head={['Pull request', 'Reviews', 'Repeated findings', 'Duplicate reviews', 'Tokens', 'Cost']}>
      {rows.map((row) => {
        const { completed, partial, failed, cancelled, active } = row.reviews;
        const kinds = [
          row.manual > 0 && `${row.manual} manual`,
          row.recoveries > 0 && `${row.recoveries} continued`,
          partial > 0 && `${partial} incomplete`,
          failed > 0 && `${failed} failed`,
          cancelled > 0 && `${cancelled} cancelled`,
          active > 0 && `${active} in progress`,
        ].filter(Boolean);
        return (
          <tr key={row.id}>
            <td>
              <code className="font-mono text-[12px]">{row.id.slice(0, 8)}</code>
              {row.lastReviewAt && (
                <Detail>
                  <Time value={row.lastReviewAt} />
                </Detail>
              )}
            </td>
            <td>
              {completed + partial + failed + cancelled + active}
              {kinds.length > 0 && <Detail>{kinds.join(', ')}</Detail>}
            </td>
            <td>{row.repeatedFindings}</td>
            <td>{row.duplicates}</td>
            <td>{format(row.inputTokens + row.outputTokens)}</td>
            <td>
              {describeCost(row.cost)}
              {row.isIncomplete && <Detail>Incomplete</Detail>}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

interface SectionProps {
  title: string;
  text: string;
  children: ReactNode;
}

export function Section({ title, text, children }: SectionProps) {
  return (
    <section>
      <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      <p className="mt-0.5 mb-3 text-[13px] text-zinc-600">{text}</p>
      {children}
    </section>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <Panel className="overflow-x-auto p-4 text-sm">
      <table className="w-full text-left tabular-nums [&_td]:py-2 [&_td]:align-top [&_td+td]:pl-4 [&_td:last-child]:text-right [&_th]:pb-1 [&_th]:font-normal [&_th+th]:pl-4 [&_th:last-child]:text-right">
        <thead className="text-zinc-600">
          <tr>
            {head.map((title) => (
              <th key={title}>{title}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">{children}</tbody>
      </table>
    </Panel>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return <span className="block text-[13px] text-zinc-600">{children}</span>;
}

function Nothing({ children }: { children: ReactNode }) {
  return (
    <Panel className="flex items-center gap-2.5 p-4 text-sm text-zinc-600">
      <CircleCheck aria-hidden className="size-4 shrink-0 text-zinc-400" />
      {children}
    </Panel>
  );
}
