import { Bug, CircleHelp, Lightbulb } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import AIStackTrace from '@/components/kokonutui/ai-stack-trace';
import { Panel, StatusMark, Ticks, type Tone } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { Metric, MetricGroup } from '@/components/kokonutui/metric-card';
import { ChangeRecording } from '@/components/change-recording';
import { FindingDismissal } from '@/components/finding-dismissal';
import { FindingFeedback } from '@/components/finding-feedback';
import { FindingRecording } from '@/components/finding-recording';
import { CurrentBadge, Time, toneOf } from '@/components/review-status';
import { SEVERITIES } from '@/components/severities';
import {
  type CodeRange,
  count,
  describeDuration,
  describeStatus,
  type Finding,
  type FindingTarget,
  type Gap,
  isActive,
  linkToCode,
  linkToRecording,
  type Report,
  type ReviewDetails,
} from '@/lib/reports';

/** Enough to fill the width. More files share the ticks. */
const MAX_TICKS = 40;

interface Props {
  apiUrl: string;
  repositoryId: string;
  review: ReviewDetails;
  /** Set if the user may rate and dismiss findings, and record the change. */
  target?: FindingTarget;
}

/** Shows one review and its report. Every text from the model is plain text, so it cannot add links or markup. */
export function ReportView({ apiUrl, repositoryId, review, target }: Props) {
  const { repository, pullRequest, headSha, isCurrent, createdAt, report } = review;
  const url = `https://github.com/${repository.owner}/${repository.name}`;
  const duration = describeDuration(review);
  return (
    <article>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Review of pull request #{pullRequest}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-zinc-600">
          <span className="flex items-center gap-1.5 font-medium text-zinc-900">
            <StatusMark tone={toneOf(review)} />
            {describeStatus(review)}
          </span>
          {isCurrent && <CurrentBadge />}
          <ExternalLink href={`${url}/pull/${pullRequest}`}>
            {repository.owner}/{repository.name}#{pullRequest}
          </ExternalLink>
          <ExternalLink href={`${url}/commit/${headSha}`}>
            <code className="font-mono text-[13px]">{headSha.slice(0, 7)}</code>
          </ExternalLink>
          <span>
            <Time value={createdAt} />
            {duration && ` · took ${duration}`}
          </span>
        </div>
      </header>
      {report ? <ReportBody {...{ apiUrl, repositoryId, review, report, target }} /> : <MissingReport review={review} />}
    </article>
  );
}

function MissingReport({ review }: { review: ReviewDetails }) {
  const explanation = explainMissingReport(review);
  if (isActive(review)) {
    return <Loader className="min-h-96" title={describeStatus(review)} subtitle={explanation} />;
  }
  const isFailed = review.status === 'failed';
  return (
    <InlineAlert className="mt-8" tone={isFailed ? 'error' : 'neutral'} title="There is no report">
      {explanation}
    </InlineAlert>
  );
}

function ReportBody({ apiUrl, repositoryId, review, report, target }: Props & { report: Report }) {
  const { advisories, unresolved, dismissed, gaps } = report;
  const [movedId, setMovedId] = useState<string>();
  const defects = SEVERITIES.flatMap(({ id }) => report.defects.filter(({ severity }) => severity === id));
  const notReviewed = gaps.filter(({ isReviewed }) => !isReviewed);
  const parts = [
    { id: 'defects', total: 1, label: count(defects.length, 'confirmed defect') },
    { id: 'questions', total: unresolved.length, label: count(unresolved.length, 'open question') },
    { id: 'not-reviewed', total: notReviewed.length, label: `${notReviewed.length} not reviewed` },
    { id: 'advisories', total: advisories.length, label: count(advisories.length, 'advisory', 'advisories') },
    { id: 'dismissed', total: dismissed.length, label: `${dismissed.length} dismissed` },
  ];
  const show = (finding: Finding) => (
    <FindingItem
      key={finding.id}
      finding={finding}
      apiUrl={apiUrl}
      repositoryId={repositoryId}
      review={review}
      target={target}
      hasMoved={finding.id === movedId}
      onMove={() => setMovedId(finding.id)}
    />
  );
  return (
    <>
      {!review.isCurrent && (
        <InlineAlert className="mt-6" tone="warning" title="This is not the current report.">
          The pull request has changed, was reviewed again, or needs no review now.
        </InlineAlert>
      )}
      {/* The findings come first on a wide screen, with the summary next to them. */}
      <div className="mt-6 grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <aside aria-label="Summary" className="top-20 self-start xl:sticky xl:order-last">
          <MetricGroup className="sm:grid-cols-2 xl:grid-cols-1">
            <Metric
              label="Confirmed defects"
              value={defects.length}
              parts={SEVERITIES.map(({ id, label, className }) => ({
                label,
                className,
                value: defects.filter(({ severity }) => severity === id).length,
              }))}
            />
            <div className="p-4">
              <p className="text-[13px] text-zinc-600">Coverage</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {report.filesReviewed}
                <span className="text-zinc-400"> / {report.filesTotal}</span>
              </p>
              <div className="mt-3">
                <Ticks tones={coverageTones(report)} />
              </div>
              <p className="mt-2 text-[13px] text-zinc-600">{describeCoverage(review, report)}</p>
            </div>
            <nav aria-label="Parts of the report" className="col-span-full flex flex-wrap gap-x-4 gap-y-1 p-4 text-[13px] xl:flex-col">
              {parts
                .filter(({ total }) => total > 0)
                .map(({ id, label }) => (
                  <a
                    key={id}
                    href={`#${id}`}
                    className="rounded text-zinc-600 underline decoration-zinc-300 underline-offset-4 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
                  >
                    {label}
                  </a>
                ))}
            </nav>
          </MetricGroup>
        </aside>
        <div className="flex min-w-0 flex-col gap-8">
          <ChangeRecording {...{ apiUrl, repositoryId, review, target }} recording={report.recording} />
          <Section id="defects" title="Confirmed defects">
            {defects.length > 0 ? defects.map(show) : <NoDefects review={review} report={report} />}
          </Section>
          {unresolved.length > 0 && (
            <Section id="questions" title="Needs human verification" note="Slopslap could neither confirm nor refute these.">
              {unresolved.map(show)}
            </Section>
          )}
          <Gaps id="not-reviewed" title="Not reviewed" tone="warn" gaps={notReviewed} />
          {advisories.length > 0 && (
            <Section id="advisories" title="Optional advisories" note="Ideas for easier maintenance. They are not defects.">
              {advisories.map(show)}
            </Section>
          )}
          {dismissed.length > 0 && (
            <Section id="dismissed" title="Dismissed" note="Someone decided that these describe intended behavior. They do not count.">
              {dismissed.map(show)}
            </Section>
          )}
          <Gaps id="less-context" title="Reviewed with less context" tone="skip" gaps={gaps.filter(({ isReviewed }) => isReviewed)} />
          <p className="border-t pt-4 text-sm text-zinc-600">
            Written by AI, which can be wrong or miss problems. The decision to merge is yours.
          </p>
        </div>
      </div>
    </>
  );
}

function coverageTones({ filesReviewed, filesTotal }: Report): Tone[] {
  const length = Math.min(filesTotal, MAX_TICKS);
  // Round down, so that a missing file always shows.
  const reviewed = filesTotal === 0 ? 0 : Math.floor((filesReviewed / filesTotal) * length);
  return Array.from({ length }, (_, index) => (index < reviewed ? 'pass' : 'warn'));
}

function NoDefects({ review, report }: { review: ReviewDetails; report: Report }) {
  return (
    <Panel className="flex items-center gap-3 p-4 text-sm">
      <StatusMark tone={toneOf(review)} />
      <p>{describeNoDefects(review, report)}</p>
    </Panel>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      {note && <p className="text-sm text-zinc-600">{note}</p>}
      <div className="mt-3 flex flex-col gap-4">{children}</div>
    </section>
  );
}

interface ItemProps extends Props {
  finding: Finding;
  hasMoved: boolean;
  onMove: () => void;
}

function FindingItem({ apiUrl, repositoryId, finding, review, target, hasMoved, onMove }: ItemProps) {
  const { severity, category, location, claim, trigger, consequence, evidence, question, recording } = finding;
  return (
    <AIStackTrace
      {...describeKind(finding)}
      category={category.replaceAll('-', ' ')}
      title={claim}
      framesTitle="Evidence"
      frames={evidence.map((item) => ({
        place: describePlace(item),
        href: linkToCode(review.repository, review.headSha, item),
        observation: item.observation,
      }))}
      footer={
        <>
          <FindingFeedback finding={finding} target={target} />
          <FindingDismissal
            // Start again after a change, even if the finding stays in its place.
            key={String(finding.dismissal !== null)}
            finding={finding}
            target={target}
            hasMoved={hasMoved}
            onMove={onMove}
          />
        </>
      }
    >
      <p className="text-[13px]">
        <ExternalLink href={linkToCode(review.repository, review.headSha, location)}>
          <code className="font-mono break-all">{describePlace(location)}</code>
        </ExternalLink>
      </p>
      <dl className="mt-3 grid gap-x-4 gap-y-0.5 text-sm break-words sm:grid-cols-[8rem_1fr] sm:gap-y-2">
        {question && <Detail label="To find out">{question}</Detail>}
        {trigger && <Detail label="When it happens">{trigger}</Detail>}
        <Detail label="Possible impact">{consequence}</Detail>
        {question && severity && <Detail label="Severity if true">{severity}</Detail>}
      </dl>
      {recording && <FindingRecording recording={recording} links={linkToRecording(apiUrl, repositoryId, finding.id)} />}
    </AIStackTrace>
  );
}

function isConfirmedDefect({ kind, question }: Finding): boolean {
  return kind === 'defect' && question === null;
}

function describeKind({ kind, severity, question }: Finding) {
  if (question !== null) return { tone: 'sky', icon: CircleHelp, label: 'Open question' } as const;
  if (kind === 'advisory') return { tone: 'zinc', icon: Lightbulb, label: 'Advisory' } as const;
  const { tone, label } = SEVERITIES.find(({ id }) => id === severity) ?? SEVERITIES[3];
  return { tone, icon: Bug, label };
}

function describePlace({ path, startLine, endLine }: CodeRange): string {
  return `${path}:${startLine === endLine ? startLine : `${startLine}-${endLine}`}`;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="mb-2 min-w-0 sm:mb-0">{children}</dd>
    </>
  );
}

function Gaps({ id, title, tone, gaps }: { id: string; title: string; tone: Tone; gaps: Gap[] }) {
  if (gaps.length === 0) return null;
  return (
    <Section id={id} title={title}>
      <Panel>
        <ul className="divide-y divide-zinc-100 px-4 text-sm">
          {gaps.map(({ path, text, specifier }, index) => (
            <li key={index} className="flex gap-3 py-3">
              <StatusMark tone={tone} />
              <div className="min-w-0">
                {path && <code className="block font-mono text-[13px] break-all">{path}</code>}
                <p className="text-zinc-600">
                  {text}
                  {specifier && (
                    <>
                      {' '}
                      (<code className="font-mono text-[13px] break-all">{specifier}</code>)
                    </>
                  )}
                  .
                </p>
              </div>
            </li>
          ))}
        </ul>
      </Panel>
    </Section>
  );
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="underline decoration-zinc-300 underline-offset-4 transition-colors hover:text-zinc-900 hover:decoration-zinc-900"
    >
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

function describeNoDefects({ status }: ReviewDetails, { dismissed }: Report): string {
  if (status === 'failed') return 'Nothing was checked, so this says nothing about the change.';
  const isIncomplete = status === 'partial';
  if (dismissed.some(isConfirmedDefect)) {
    const rest = isIncomplete ? ' The rest of the change was not reviewed.' : '';
    return `None left. All confirmed defects were dismissed as intended behavior.${rest}`;
  }
  if (isIncomplete) return 'None in the reviewed part. The rest of the change may contain defects.';
  return 'None found. The change may still contain problems that the review did not find.';
}

function explainMissingReport({ status, isPublishing }: ReviewDetails): string {
  if (isPublishing) return 'The review is finished. The report appears here once its summary is on GitHub.';
  if (status === 'queued') return 'This review waits for its turn. The report appears here when it is ready.';
  if (status === 'running') return 'This review is running. The report appears here when it is ready.';
  if (status === 'cancelled') return 'This review was cancelled, because its result was no longer needed.';
  return 'The review failed before it had a result, so nothing is known about this change.';
}
