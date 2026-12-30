import type { ReactNode } from 'react';

// What a script can import from "recorder". It is bundled together with the script and the code under review, and runs
// next to them. Keep its functions few and their names obvious, because their description is part of every question.

/** Passes a message to the program that records. */
type Host = (name: string, value: object) => Promise<void>;
const host = (globalThis as unknown as { __recorder: Host }).__recorder;

const start = performance.now();
const now = () => Math.round(performance.now() - start);
let lastId = 0;
const failures: string[] = [];
const requests: string[] = [];
/** Requests without an answer, and when the last one ended. */
let pending = 0;
let settledAt = 0;

export function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  // React adds references to an element that JSON cannot show.
  if (typeof Element !== 'undefined' && value instanceof Element) return value.textContent ?? '';
  return JSON.stringify(value, (_, part: unknown) => (typeof part === 'bigint' ? String(part) : part)) ?? String(value);
}

/** Called for every error that nothing caught. */
export function noteCrash(error: unknown): void {
  failures.push(describe(error));
  void host('mark', { id: ++lastId, kind: 'error', label: describe(error), at: now() });
}

async function span<T>(kind: string, label: string, work: () => T | Promise<T>): Promise<T> {
  const id = ++lastId;
  void host('start', { id, kind, label, at: now() });
  try {
    const result = await work();
    void host('end', { id, at: now() });
    return result;
  } catch (error) {
    void host('end', { id, at: now(), error: describe(error) });
    throw error;
  }
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Add a line to the timeline. */
export const note = (label: string) => host('mark', { id: ++lastId, kind: 'note', label, at: now() });

/**
 * Run something, and show in the timeline how long it took. Returns the result, or the error in its place. If it threw
 * the error, a script would have to catch it, and could easily lose what it should show.
 */
export async function run<T>(label: string, work: () => T | Promise<T>): Promise<T | Error> {
  try {
    return await span('run', label, work);
  } catch (error) {
    return error instanceof Error ? error : new Error(describe(error));
  }
}

/** Start everything at the same moment. Returns each result, or the error in its place. */
export const race = (work: Record<string, () => unknown>): Promise<unknown[]> =>
  Promise.all(Object.entries(work).map(([label, one]) => run(label, one)));

interface Reply {
  status?: number;
  body?: unknown;
  delay?: number;
}
type Route = Reply | ((body: unknown) => Reply | Promise<Reply>);

/** Answer the requests of fetch, such as { 'POST /api/pay': { delay: 600, body: { ok: true } } }. */
export function server(routes: Record<string, Route>): void {
  globalThis.fetch = async (input, init) => {
    const request = new Request(new URL(input instanceof Request ? input.url : input, 'http://app.test'), input instanceof Request ? input : init);
    const { pathname } = new URL(request.url);
    const name = `${request.method} ${pathname}`;
    requests.push(name);
    pending++;
    return span('request', name, async () => {
      const route = routes[name] ?? routes[pathname];
      const text = await request.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // Not JSON, so leave it as it is.
      }
      const reply: Reply = typeof route === 'function' ? await route(body) : (route ?? { status: 404 });
      await wait(reply.delay ?? 0);
      return Response.json(reply.body ?? null, { status: reply.status ?? 200 });
    }).finally(() => {
      pending--;
      settledAt = now();
    });
  };
}

/** How often a request was sent, such as calls('POST /api/pay'). */
export const calls = (name: string) => requests.filter((one) => one === name).length;

/** The errors that nothing caught so far. */
export const crashes = () => [...failures];

/** Show a React element in the page. */
export async function render(element: ReactNode): Promise<void> {
  // Loaded only here, because a script without a page has no DOM.
  const { createRoot } = await import('react-dom/client');
  createRoot(document.getElementById('app')!, { onUncaughtError: noteCrash }).render(element);
  await wait(300);
}

/** Click with the real mouse on a button or text by its name, or on a CSS selector that starts with "#", "." or "[". */
export async function click(target: string, times = 1, gap = 120): Promise<void> {
  await host('point', { target });
  for (let count = 1; count <= times; count++) {
    const label = times === 1 ? `Click ${target}` : `Click ${count} on ${target}`;
    void host('mark', { id: ++lastId, kind: 'click', label, at: now() });
    await host('click', {});
    if (count < times) await wait(gap);
  }
}

/** Replace the text of a field, found by its label or placeholder, or by a CSS selector. */
export async function type(target: string, text: string): Promise<void> {
  await host('point', { target, isField: true });
  await host('click', {});
  void host('mark', { id: ++lastId, kind: 'click', label: `Type "${text}"`, at: now() });
  await host('type', { text });
}

/** How long nothing may happen before the result counts, and how long to wait for that. */
const QUIET_MS = 300;
const MAX_WAIT_MS = 3000;

/** Wait until all requests are answered and the page had time to show it. */
export async function settle(): Promise<void> {
  const start = now();
  const isBusy = () => pending > 0 || now() - Math.max(start, settledAt) < QUIET_MS;
  while (isBusy() && now() - start < MAX_WAIT_MS) await wait(50);
}

/**
 * Compare what should be true with what is. The defect is shown if they differ. A function is read after the last
 * request was answered, so that a script does not have to guess how long to wait.
 */
export async function check(label: string, expected: unknown, given: unknown): Promise<void> {
  let actual = given;
  if (typeof given === 'function') {
    const start = now();
    await settle();
    const read = async () => {
      try {
        return await given();
      } catch (error) {
        return error;
      }
    };
    actual = await read();
    while (describe(actual) !== describe(expected) && now() - start < MAX_WAIT_MS) {
      await wait(100);
      actual = await read();
    }
  }
  await host('check', { label, expected: describe(expected), actual: describe(actual) });
}
