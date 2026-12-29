import { Panel } from '@/components/kokonutui/ai-test-results';
import { Metric, MetricGroup } from '@/components/kokonutui/metric-card';
import { SEVERITIES } from '@/components/severities';
import { describeRate, type Overview } from '@/lib/overview';
import { describeMs } from '@/lib/reports';

export const OUTCOMES = [
  { id: 'completed', label: 'Completed', className: 'bg-emerald-500' },
  { id: 'partial', label: 'Incomplete', className: 'bg-amber-400' },
  { id: 'failed', label: 'Failed', className: 'bg-rose-500' },
  { id: 'cancelled', label: 'Cancelled', className: 'bg-zinc-300' },
] as const;

const VERDICTS = [
  { id: 'correct', label: 'Correct', className: 'bg-emerald-600' },
  { id: 'incorrect', label: 'Incorrect', className: 'bg-rose-600' },
  { id: 'unsure', label: 'Unsure', className: 'bg-zinc-400' },
] as const;

const sum = (values: Record<string, number>) => Object.values(values).reduce((total, value) => total + value, 0);

/** Summarizes the reviews of all repositories that the user can see. */
export function OverviewView({ overview }: { overview: Overview }) {
  const { reviews, activeDefects, completionRate, averageDurationMs, acceptanceRate, feedback } = overview;
  if (sum(reviews) === 0) {
    return (
      <Panel className="p-4 text-sm text-zinc-600">No review has finished yet. The numbers appear here after the first one.</Panel>
    );
  }
  return (
    <MetricGroup className="sm:grid-cols-2 xl:grid-cols-[1.2fr_1.6fr_1fr_1fr_1fr]">
      <Metric
        label="Active defects"
        value={sum({ ...activeDefects })}
        parts={SEVERITIES.map(({ id, label, className }) => ({ label, className, value: activeDefects[id] }))}
      />
      <Metric
        label="Finished reviews"
        value={sum(reviews)}
        parts={OUTCOMES.map(({ id, ...look }) => ({ ...look, value: reviews[id] }))}
      />
      <Metric
        label="Completion rate"
        value={completionRate === null ? null : describeRate(completionRate)}
        note="Reviews that covered every file they should."
      />
      <Metric
        label="Average review time"
        value={averageDurationMs === null ? null : describeMs(averageDurationMs)}
        note="From request to result, for completed reviews."
      />
      <Metric
        className="sm:max-xl:col-span-2"
        label="Acceptance rate"
        value={acceptanceRate === null ? null : describeRate(acceptanceRate)}
        note={describeAcceptance(overview)}
      />
      {feedback.rated > 0 && (
        <div className="col-span-full flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2.5 text-[13px] text-zinc-600">
          <span>
            Rated findings{' '}
            <span className="font-medium text-zinc-900 tabular-nums">
              {feedback.rated} of {feedback.published}
            </span>
          </span>
          {VERDICTS.map(({ id, label, className }) => (
            <span key={id} className="flex items-center gap-1.5">
              <span aria-hidden className={`size-2 rounded-full ${className}`} />
              {label} <span className="font-medium text-zinc-900 tabular-nums">{feedback[id]}</span>
            </span>
          ))}
        </div>
      )}
    </MetricGroup>
  );
}

function describeAcceptance({ acceptanceRate, feedback: { rated, accepted, rejected, disputed } }: Overview): string {
  if (rated === 0) return 'No finding has a rating yet.';
  const left = [disputed > 0 && `${disputed} disputed`, rated > accepted + rejected + disputed && `${rated - accepted - rejected - disputed} undecided`];
  const notCounted = left.filter(Boolean).join(', ');
  const basis = acceptanceRate === null ? 'No clear answers yet.' : `${accepted} of ${accepted + rejected} rated as correct.`;
  return notCounted ? `${basis} Not counted: ${notCounted}.` : basis;
}
