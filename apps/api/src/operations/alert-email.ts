import type { Alert } from '@slopslap/backend';
import { OPERATIONS_PATH } from './require-operator.js';

/** More would make the email hard to read. The operations page has the rest. */
const MAX_LISTED = 20;

export interface Email {
  subject: string;
  text: string;
  html: string;
}

type AlertFields = Pick<Alert, 'kind' | 'reviewId' | 'attempt' | 'operation' | 'category' | 'occurredAt'>;

const KINDS: Record<Alert['kind'], { title: string; advice: string }> = {
  blockedRoute: {
    title: 'No provider meets the privacy rules',
    advice: 'Slopslap sent no code and left the review incomplete. Check the providers of the review model at OpenRouter.',
  },
  lateRecovery: {
    title: 'An interrupted review did not continue within 5 minutes',
    advice: 'Check that a worker is running and that Redis is available.',
  },
};

const OPERATIONS: Partial<Record<Alert['operation'], string>> = {
  candidates: 'Find problems',
  verification: 'Check a finding',
  deduplication: 'Find repeated findings',
  comparison: 'Compare with dismissed findings',
  recording: 'Record a defect',
  demonstration: 'Record the change',
  attempt: 'Whole attempt',
};

/** Describe the alerts in one email. Every value is an ID, a time, or a fixed text, so it holds no content or HTML. */
export function writeAlertEmail(alerts: AlertFields[], webUrl: string): Email {
  const [first] = alerts;
  const items = alerts.slice(0, MAX_LISTED).map(({ kind, reviewId, attempt, operation, category, occurredAt }) => ({
    ...KINDS[kind],
    time: `${occurredAt.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
    details: `${OPERATIONS[operation] ?? operation} · attempt ${attempt} · ${category}`,
    reviewId,
    url: `${webUrl}${OPERATIONS_PATH}/reviews/${reviewId}`,
  }));
  const more = alerts.length - items.length;
  const note = more > 0 ? `${more} more on ${webUrl}${OPERATIONS_PATH}` : null;
  return {
    subject: alerts.length === 1 && first ? `Slopslap: ${KINDS[first.kind].title}` : `Slopslap: ${alerts.length} alerts`,
    text: [
      ...items.map(({ title, time, details, reviewId, advice, url }) =>
        [title, time, details, `Review ${reviewId}`, advice, url].join('\n'),
      ),
      ...(note ? [note] : []),
    ].join('\n\n'),
    html: layOut(
      items
        .map(
          ({ title, time, details, reviewId, advice, url }) => `
    <div style="margin:0 0 16px;padding:20px;border:1px solid #e4e4e7;border-radius:16px;background:#ffffff">
      <p style="margin:0;font-size:16px;font-weight:600">${title}</p>
      <p style="margin:4px 0 0;color:#52525b">${time}<br>${details}</p>
      <p style="margin:12px 0 0">${advice}</p>
      <p style="margin:12px 0 0;font-family:monospace;font-size:12px;color:#52525b">Review ${reviewId}</p>
      <p style="margin:16px 0 0"><a href="${url}" style="${BUTTON}">Follow the review</a></p>
    </div>`,
        )
        .join('') + (note ? `<p style="color:#52525b">${note}</p>` : ''),
    ),
  };
}

export function writeTestEmail(webUrl: string): Email {
  const text = 'Alerts about blocked model providers and late recoveries will arrive at this address.';
  return {
    subject: 'Slopslap: alerts work',
    text: `${text}\n\n${webUrl}${OPERATIONS_PATH}`,
    html: layOut(`<p style="margin:0 0 16px">${text}</p>
    <p style="margin:0"><a href="${webUrl}${OPERATIONS_PATH}" style="${BUTTON}">Open Operations</a></p>`),
  };
}

const BUTTON =
  'display:inline-block;padding:9px 16px;border-radius:999px;background:#18181b;color:#ffffff;text-decoration:none;font-weight:500';

/** Mail programs support few styles, and only inline ones. */
function layOut(content: string): string {
  return `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#fafafa;color:#18181b;font:14px/1.5 -apple-system,'Segoe UI',sans-serif">
  <div style="max-width:560px;margin:0 auto">
    <p style="margin:0 0 20px;font-size:16px;font-weight:600"><span style="color:#ff5c00">&#9679;</span> Slopslap</p>
    ${content}
  </div>
</body>
</html>`;
}
