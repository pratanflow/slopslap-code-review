import { Settings } from 'lucide-react';
import Link from 'next/link';
import { Tooltip } from '@/components/affectui/tooltip';
import { Panel, Stat, StatusMark } from '@/components/kokonutui/ai-test-results';
import { Time, toneOf } from '@/components/review-status';
import { SEVERITIES } from '@/components/severities';
import { Button } from '@/components/ui/button';
import { countDefects, type RepositoryState, sortByUrgency, type TokenUsage } from '@/lib/overview';
import { describeStatus } from '@/lib/reports';
import { fullName } from '@/lib/repositories';

const format = (tokens: number) => tokens.toLocaleString('en');

interface Props {
  repositories: RepositoryState[];
  /** Only the repositories that the user administers. */
  tokenUsage: TokenUsage[];
}

/** Lists the repositories, those with the worst defects first. */
export function RepositoryTable({ repositories, tokenUsage }: Props) {
  const usage = new Map(tokenUsage.map((entry) => [entry.repository.id, entry]));
  const hasUsage = tokenUsage.some(({ inputTokens, outputTokens, isIncomplete }) => inputTokens + outputTokens > 0 || isIncomplete);
  return (
    <Panel>
      <table className="w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_th]:h-9 [&_th]:px-4 [&_th]:text-[13px] [&_th]:font-medium [&_th]:text-zinc-500">
        <thead className="border-b border-zinc-100 bg-zinc-50">
          <tr>
            <th>Repository</th>
            <th>Active defects</th>
            <th className="max-md:hidden">Last review</th>
            {hasUsage && (
              <th className="text-right max-lg:hidden" title="Only administrators of a repository see its usage.">
                Tokens in / out
              </th>
            )}
            <th>
              <span className="sr-only">Settings</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {sortByUrgency(repositories).map((repository) => (
            <tr key={repository.id} className="relative transition-colors hover:bg-zinc-50">
              <td>
                <Link
                  href={`/repositories/${repository.id}`}
                  // The link covers the whole row.
                  className="font-medium break-words outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-zinc-400 focus-visible:after:ring-inset"
                >
                  {fullName(repository)}
                </Link>
              </td>
              <td>
                <Defects repository={repository} />
              </td>
              <td className="text-[13px] text-zinc-600 max-md:hidden">
                <LastReview repository={repository} />
              </td>
              {hasUsage && (
                <td className="text-right text-[13px] text-zinc-600 tabular-nums max-lg:hidden">
                  <Tokens usage={usage.get(repository.id)} />
                </td>
              )}
              <td className="w-0 text-right">
                {repository.permission === 'admin' && (
                  // Above the link of the row.
                  <Tooltip content={`Settings of ${fullName(repository)}`}>
                    <Button asChild variant="ghost" size="icon-sm" className="relative z-10 -my-1 text-zinc-600">
                      <Link href={`/repositories/${repository.id}/settings`} aria-label={`Settings of ${fullName(repository)}`}>
                        <Settings aria-hidden />
                      </Link>
                    </Button>
                  </Tooltip>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function Defects({ repository: { activeDefects, latestReview } }: { repository: RepositoryState }) {
  if (countDefects(activeDefects) === 0) {
    // Without a review, "none" would look like a clean result.
    return <span className="text-[13px] text-zinc-500">{latestReview ? 'None known' : 'Not reviewed yet'}</span>;
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {SEVERITIES.filter(({ id }) => activeDefects[id] > 0).map(({ id, label, tone }) => (
        <Stat key={id} tone={tone === 'rose' ? 'fail' : tone === 'amber' ? 'warn' : 'skip'}>
          {activeDefects[id]} {label.toLowerCase()}
        </Stat>
      ))}
    </span>
  );
}

function LastReview({ repository: { latestReview } }: { repository: RepositoryState }) {
  if (!latestReview) return '–';
  return (
    <span className="flex items-center gap-2">
      <StatusMark tone={toneOf(latestReview)} className="size-4" />
      <span>
        {describeStatus(latestReview)} · #{latestReview.pullRequest} · <Time value={latestReview.createdAt} />
      </span>
    </span>
  );
}

function Tokens({ usage }: { usage?: TokenUsage }) {
  if (!usage) return '–';
  return (
    <>
      {format(usage.inputTokens)} / {format(usage.outputTokens)}
      {usage.isIncomplete && <span className="block">Incomplete: some usage was not reported.</span>}
    </>
  );
}
