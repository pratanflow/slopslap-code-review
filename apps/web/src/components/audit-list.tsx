'use client';

import { useState } from 'react';
import { Panel, StatusMark } from '@/components/kokonutui/ai-test-results';
import { Section } from '@/components/operations-view';
import { Time } from '@/components/review-status';
import { Button } from '@/components/ui/button';
import { AUDIT_ACTIONS, type AuditEvent, type AuditPage, fetchOlderEvents } from '@/lib/operations';
import { describeError } from '@/lib/request';

const SHOWN = 8;

/** Shows who did what, by ID, and what was refused (NFR-SEC-008). */
export function AuditList({ apiUrl, first }: { apiUrl: string; first: AuditPage }) {
  const [isOpen, setIsOpen] = useState(false);
  const [older, setOlder] = useState<AuditPage>();
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const known = new Set(older?.events.map(({ id }) => id));
  const events = [...first.events.filter(({ id }) => !known.has(id)), ...(older?.events ?? [])];
  const { hasMore } = older ?? first;

  async function handleMore() {
    if (!isOpen && events.length > SHOWN) return setIsOpen(true);
    const last = events.at(-1);
    if (!last) return;
    setIsLoading(true);
    setError('');
    try {
      const page = await fetchOlderEvents(apiUrl, last.id);
      setOlder({ events: [...(older?.events ?? []), ...page.events], hasMore: page.hasMore });
      setIsOpen(true);
    } catch (cause) {
      setError(describeError(cause));
    }
    setIsLoading(false);
  }

  return (
    <div className="mt-12">
      <Section isFolded title="Security events" text="Sign-ins, refused access, and changes of connections. They are kept for 90 days.">
        <Panel>
          {events.length === 0 ? (
            <p className="p-5 text-sm text-zinc-600">Nothing was recorded yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 px-5 py-1.5">
              {(isOpen ? events : events.slice(0, SHOWN)).map((event) => (
                <Item key={event.id} event={event} />
              ))}
            </ul>
          )}
          {(hasMore || (!isOpen && events.length > SHOWN)) && (
            <div className="flex items-center gap-3 border-t border-black/[0.06] px-5 py-3">
              <Button variant="outline" onClick={handleMore} disabled={isLoading}>
                {isLoading ? 'Loading…' : 'Show older events'}
              </Button>
              <p role="alert" className="text-sm text-rose-700">
                {error}
              </p>
            </div>
          )}
        </Panel>
      </Section>
    </div>
  );
}

function Item({ event }: { event: AuditEvent }) {
  const { action, outcome, occurredAt, actorId, repositoryId, reviewId, requestId } = event;
  const isDenied = outcome === 'denied';
  const ids = [
    ['User', actorId],
    ['Repository', repositoryId],
    ['Review', reviewId],
    ['Request', requestId],
  ].filter(([, id]) => id);
  return (
    <li className="flex items-start gap-3 py-3 text-sm">
      <StatusMark tone={isDenied ? 'warn' : 'pass'} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{AUDIT_ACTIONS[action][isDenied ? 1 : 0]}</p>
        <p className="mt-0.5 text-[13px] text-zinc-600">
          <Time value={occurredAt} />
          {ids.map(([label, id]) => (
            <span key={label} title={id ?? undefined}>
              {' '}
              · {label} <code className="font-mono text-[12px]">{id?.slice(0, 8)}</code>
            </span>
          ))}
        </p>
      </div>
    </li>
  );
}
