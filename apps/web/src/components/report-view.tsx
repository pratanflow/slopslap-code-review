import type { ReactNode } from 'react';
import { CurrentBadge, StatusBadge, Time } from '@/components/review-status';
import {
  type CodeRange,
  count,
  describeDuration,
  type Finding,
  type Gap,
  linkToCode,
  type Report,
  type ReviewDetails,
} from '@/lib/reports';
import { cn } from '@/lib/utils';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
const SEVERITY_COLORS = {
  critical: 'bg-red-700 text-white',
  high: 'bg-red-50 text-red-800',
  medium: 'bg-amber-50 text-amber-900',
  low: 'bg-neutral-100 text-neutral-700',
};

/** Shows one review and its report. Every text from the model is plain text, so it cannot add links or markup. */
export function ReportView({ review }: { review: ReviewDetails }) {
  const { repository, pullRequest, headSha, isCurrent, createdAt, report } = review;
  const url = `https://github.com/${repository.owner}/${repository.name}`;
  const duration = describeDuration(review);
  return (
    <article>
      <header className="mt-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-1 text-2xl font-semibold">Review of pull request #{pullRequest}</h1>
          <StatusBadge {...review} />
          {isCurrent && <CurrentBadge />}
        </div>
        <p className="mt-2 text-sm break-words text-neutral-600">
          <ExternalLink href={`${url}/pull/${pullRequest}`}>
            {repository.owner}/{repository.name}#{pullRequest}
          </ExternalLink>{' '}
          · commit{' '}
          <ExternalLink href={`${url}/commit/${headSha}`}>
            <code>{headSha.slice(0, 7)}</code>
          </ExternalLink>{' '}
          · <Time value={createdAt} />
          {duration && ` · took ${duration}`}
        </p>
      </header>
      {report ? (
        <>
          {!isCurrent && (
            <p className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              This is not the current report. The pull request has changed, was reviewed again, or needs no review now.
            </p>
          )}
          <ReportBody review={review} report={report} />
        </>
      ) : (
        <p className="mt-6 rounded-lg border p-4">{explainMissingReport(review)}</p>
      )}
    </article>
  );
}

function ReportBody({ review, report }: { review: ReviewDetails; report: Report }) {
  const { advisories, unresolved, gaps } = report;
  const defects = SEVERITIES.flatMap((severity) => report.defects.filter((defect) => defect.severity === severity));
  const show = (finding: Finding) => <FindingItem key={finding.id} finding={finding} review={review} />;
  return (
    <>
      <p className="mt-6">{describeCoverage(review, report)}</p>
      <dl className="mt-4 grid grid-cols-3 divide-x rounded-lg border">
        <Total label="Confirmed defects" value={defects.length} />
        <Total label="Open questions" value={unresolved.length} />
        <Total label="Advisories" value={advisories.length} />
      </dl>

      <Section title="Confirmed defects">
        {defects.length > 0 ? (
          <ul className="flex flex-col gap-4">{defects.map(show)}</ul>
        ) : (
          <p className="text-neutral-600">{describeNoDefects(review)}</p>
        )}
      </Section>
      {unresolved.length > 0 && (
        <Section title="Needs human verification" note="Slopslap could neither confirm nor refute these.">
          <ul className="flex flex-col gap-4">{unresolved.map(show)}</ul>
        </Section>
      )}
      <Gaps title="Not reviewed" gaps={gaps.filter(({ isReviewed }) => !isReviewed)} />
      {advisories.length > 0 && (
        <Section title="Optional advisories" note="Ideas for easier maintenance. They are not defects.">
          <ul className="flex flex-col gap-4">{advisories.map(show)}</ul>
        </Section>
      )}
      <Gaps title="Reviewed with less context" gaps={gaps.filter(({ isReviewed }) => isReviewed)} />
      <p className="mt-10 border-t pt-4 text-sm text-neutral-600">
        Written by AI, which can be wrong or miss problems. The decision to merge is yours.
      </p>
    </>
  );
}

function Total({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col-reverse justify-end p-3">
      <dt className="text-sm text-neutral-600">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-medium">{title}</h2>
      {note && <p className="text-sm text-neutral-600">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function FindingItem({ finding, review }: { finding: Finding; review: ReviewDetails }) {
  const { severity, category, location, claim, trigger, consequence, evidence, question } = finding;
  return (
    <li className="rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {severity && (
          <span className={cn('rounded-md px-2 py-0.5 font-medium capitalize', SEVERITY_COLORS[severity])}>
            {severity}
          </span>
        )}
        <span className="text-neutral-600">{category.replaceAll('-', ' ')}</span>
      </div>
      <h3 className="mt-2 font-medium break-words">{claim}</h3>
      <p className="mt-1 text-sm">
        <CodeLink range={location} review={review} />
      </p>
      <dl className="mt-3 grid gap-x-4 gap-y-0.5 text-sm break-words sm:grid-cols-[8rem_1fr] sm:gap-y-2">
        {question && <Detail label="To find out">{question}</Detail>}
        {trigger && <Detail label="When it happens">{trigger}</Detail>}
        <Detail label="Possible impact">{consequence}</Detail>
        {evidence.length > 0 && (
          <Detail label="Evidence">
            <ul className="flex flex-col gap-1.5">
              {evidence.map((item, index) => (
                <li key={index}>
                  <CodeLink range={item} review={review} />
                  <br />
                  {item.observation}
                </li>
              ))}
            </ul>
          </Detail>
        )}
      </dl>
    </li>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-neutral-600">{label}</dt>
      <dd className="mb-2 min-w-0 sm:mb-0">{children}</dd>
    </>
  );
}

function Gaps({ title, gaps }: { title: string; gaps: Gap[] }) {
  if (gaps.length === 0) return null;
  return (
    <Section title={title}>
      <ul className="flex flex-col gap-2 text-sm">
        {gaps.map(({ path, text, specifier }, index) => (
          <li key={index} className="break-words">
            {path && <code className="break-all">{path}</code>}
            {path && ': '}
            {text}
            {specifier && (
              <>
                {' '}
                (<code className="break-all">{specifier}</code>)
              </>
            )}
            .
          </li>
        ))}
      </ul>
    </Section>
  );
}

function CodeLink({ range, review: { repository, headSha } }: { range: CodeRange; review: ReviewDetails }) {
  const { path, startLine, endLine } = range;
  return (
    <ExternalLink href={linkToCode(repository, headSha, range)}>
      <code className="break-all">
        {path}:{startLine === endLine ? startLine : `${startLine}-${endLine}`}
      </code>
    </ExternalLink>
  );
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:no-underline">
      {children}
    </a>
  );
}

function describeCoverage({ status }: ReviewDetails, { filesReviewed, filesTotal }: Report): string {
  const files = `${filesReviewed} of ${count(filesTotal, 'reviewable file')} reviewed.`;
  if (status === 'failed') return `The review failed. ${files}`;
  if (status === 'partial') return `The review is incomplete. ${files}`;
  return `The review is complete. ${files}`;
}

function describeNoDefects({ status }: ReviewDetails): string {
  if (status === 'failed') return 'Nothing was checked, so this says nothing about the change.';
  if (status === 'partial') return 'None in the reviewed part. The rest of the change may contain defects.';
  return 'None found. The change may still contain problems that the review did not find.';
}

function explainMissingReport({ status, isPublishing }: ReviewDetails): string {
  if (isPublishing) return 'The review is finished. The report appears here once its summary is on GitHub.';
  if (status === 'queued') return 'This review waits for its turn. The report appears here when it is ready.';
  if (status === 'running') return 'This review is running. The report appears here when it is ready.';
  if (status === 'cancelled') return 'This review was cancelled, because its result was no longer needed.';
  return 'The review failed before it had a result, so nothing is known about this change.';
}
