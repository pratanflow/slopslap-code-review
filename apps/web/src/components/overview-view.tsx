import { Panel } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import MetricCard from '@/components/kokonutui/metric-card';
import { SEVERITIES } from '@/components/severities';
import { describeRate, type Overview, type TokenUsage } from '@/lib/overview';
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
  const { reviews, activeDefects, completionRate, averageDurationMs, acceptanceRate, feedback, tokenUsage } = overview;
  const used = tokenUsage.filter(({ inputTokens, outputTokens, isIncomplete }) => inputTokens + outputTokens > 0 || isIncomplete);
  return (
    <div className="flex flex-col gap-4">
      {overview.incomplete && (
        <InlineAlert tone="warning" title="These numbers may be too low">
          GitHub could not confirm your access to every repository, so some are not counted.
        </InlineAlert>
      )}
      {sum(reviews) === 0 ? (
        <Panel className="p-5 text-sm text-zinc-600">
          No review has finished yet. The numbers appear here after the first one.
        </Panel>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <MetricCard
              label="Finished reviews"
              value={sum(reviews)}
              parts={OUTCOMES.map(({ id, ...look }) => ({ ...look, value: reviews[id] }))}
            />
            <MetricCard
              label="Active defects"
              value={sum(activeDefects)}
              parts={SEVERITIES.map(({ id, label, className }) => ({ label, className, value: activeDefects[id] }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <MetricCard
              label="Completion rate"
              value={completionRate === null ? null : describeRate(completionRate)}
              note="Reviews that covered every file they should."
            />
            <MetricCard
              label="Average review time"
              value={averageDurationMs === null ? null : describeMs(averageDurationMs)}
              note="From request to result, for completed reviews."
            />
            <MetricCard
              label="Acceptance rate"
              value={acceptanceRate === null ? null : describeRate(acceptanceRate)}
              note={describeAcceptance(overview)}
            />
          </div>
          {feedback.rated > 0 && (
            <MetricCard
              label="Rated findings"
              value={`${feedback.rated} of ${feedback.published}`}
              note="How many ratings of each kind people gave:"
              parts={VERDICTS.map(({ id, ...look }) => ({ ...look, value: feedback[id] }))}
            />
          )}
        </>
      )}
      {used.length > 0 && <TokenTable usage={used} />}
    </div>
  );
}

function describeAcceptance({ acceptanceRate, feedback: { rated, accepted, rejected, disputed } }: Overview): string {
  if (rated === 0) return 'No finding has a rating yet.';
  const left = [disputed > 0 && `${disputed} disputed`, rated > accepted + rejected + disputed && `${rated - accepted - rejected - disputed} undecided`];
  const notCounted = left.filter(Boolean).join(', ');
  const basis = acceptanceRate === null ? 'No clear answers yet.' : `${accepted} of ${accepted + rejected} rated as correct.`;
  return notCounted ? `${basis} Not counted: ${notCounted}.` : basis;
}

function TokenTable({ usage }: { usage: TokenUsage[] }) {
  const format = (tokens: number) => tokens.toLocaleString('en');
  return (
    <Panel className="p-5 text-sm">
      <h2 className="font-medium">Token usage</h2>
      <p className="text-zinc-600">Only administrators of a repository see its usage.</p>
      <table className="mt-3 w-full text-left tabular-nums [&_td]:py-1.5 [&_td+td]:text-right [&_th]:pb-1 [&_th+th]:text-right">
        <thead className="text-zinc-600">
          <tr>
            <th className="font-normal">Repository</th>
            <th className="font-normal">Input</th>
            <th className="font-normal">Output</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {usage.map(({ repository, inputTokens, outputTokens, isIncomplete }) => (
            <tr key={repository.id}>
              <td className="pr-3 break-all">
                {repository.owner}/{repository.name}
                {isIncomplete && <span className="block text-zinc-600">Incomplete: some usage was not reported.</span>}
              </td>
              <td className="pl-3">{format(inputTokens)}</td>
              <td className="pl-3">{format(outputTokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

/** Keeps the space of the numbers while they load, so the list below does not jump. */
export function OverviewPlaceholder() {
  const box = 'rounded-[22px] bg-zinc-950/[0.035] motion-safe:animate-pulse';
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">Loading the overview…</span>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={`h-52 ${box}`} />
        <div className={`h-52 ${box}`} />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[1, 2, 3].map((key) => (
          <div key={key} className={`h-36 ${box}`} />
        ))}
      </div>
    </div>
  );
}
