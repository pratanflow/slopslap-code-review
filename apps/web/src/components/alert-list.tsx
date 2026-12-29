'use client';

import { ChevronRight, Mail } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import { Time } from '@/components/review-status';
import { Button } from '@/components/ui/button';
import { type Alert, ALERTS, type Alerts, OPERATIONS, sendTestEmail } from '@/lib/operations';
import { describeError } from '@/lib/request';

const SHOWN = 3;

/** What operators must know now, and whether they also hear about it by email (NFR-OBS-004). */
export function AlertList({ apiUrl, alerts: { alerts, isEmailEnabled } }: { apiUrl: string; alerts: Alerts }) {
  return (
    <section aria-labelledby="alerts" className="mb-6">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <h2 id="alerts" className="text-sm font-semibold">
              Alerts
            </h2>
            <p className="text-[13px] text-zinc-600">
              {alerts.length === 0 ? 'Nothing needs your attention.' : 'Events that Slopslap cannot solve by itself.'}
            </p>
          </div>
          {isEmailEnabled ? (
            <TestEmail apiUrl={apiUrl} />
          ) : (
            <p className="text-sm text-zinc-600">Emails are off. Set RESEND_API_KEY to get them.</p>
          )}
        </div>
        {alerts.length > 0 && <Items alerts={alerts.slice(0, SHOWN)} isEmailEnabled={isEmailEnabled} />}
        {alerts.length > SHOWN && (
          <details className="border-t border-black/[0.06] text-sm">
            <summary className="cursor-pointer px-4 py-3 text-zinc-600 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset">
              Show {alerts.length - SHOWN} more
            </summary>
            <Items alerts={alerts.slice(SHOWN)} isEmailEnabled={isEmailEnabled} />
          </details>
        )}
      </Panel>
    </section>
  );
}

function Items({ alerts, isEmailEnabled }: { alerts: Alert[]; isEmailEnabled: boolean }) {
  return (
    <ul className="border-t border-black/[0.06] p-1.5">
      {alerts.map(({ id, kind, reviewId, operation, attempt, occurredAt, emailedAt }) => (
        <li key={id}>
          <Link
            href={`/operations/reviews/${reviewId}`}
            className="group flex items-center gap-3 rounded-xl px-3.5 py-3 outline-none transition-colors duration-150 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <StatusMark tone="fail" />
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium">{ALERTS[kind]}</span>
              <span className="mt-0.5 block text-[13px] text-zinc-600">
                <Time value={occurredAt} /> · {OPERATIONS[operation]} · attempt {attempt}
                {isEmailEnabled && ` · ${emailedAt ? 'emailed' : 'not emailed'}`} ·{' '}
                <code className="font-mono text-[12px]">{reviewId.slice(0, 8)}</code>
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

function TestEmail({ apiUrl }: { apiUrl: string }) {
  const [isSending, setIsSending] = useState(false);
  const [result, setResult] = useState('');
  async function handleClick() {
    setIsSending(true);
    setResult('');
    try {
      await sendTestEmail(apiUrl);
      setResult('Sent. Check your inbox.');
    } catch (error) {
      setResult(describeError(error));
    }
    setIsSending(false);
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="status" className="text-sm text-zinc-600">
        {result}
      </p>
      <Button variant="outline" onClick={handleClick} disabled={isSending}>
        <Mail aria-hidden /> {isSending ? 'Sending…' : 'Send a test email'}
      </Button>
    </div>
  );
}
