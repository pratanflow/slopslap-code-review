import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import type * as Source from '../src/record.js';

// The build, because a script without a page runs in a process of its own.
const build = '../dist/record.js';
const { record }: typeof Source = await import(build);

// These tests start a browser: pnpm --filter @slopslap/recorder check:recorder
// Set RECORDINGS to a folder to look at what they record.

const repository = fileURLToPath(new URL('repository', import.meta.url));
const stubs = [{ specifier: '@vendor/analytics', code: 'export const track = () => {};' }];
const checkout = (steps: string) => `
import { calls, check, click, render, server, wait } from 'recorder';
import { Checkout } from '/repo/src/components/checkout';
server({ 'POST /api/pay': { delay: 700, body: { ok: true } } });
await render(<Checkout total={42} />);
${steps}
await wait(900);
await check('A double click pays once', 1, calls('POST /api/pay'));`;

async function show(name: string, scenario: Parameters<typeof record>[0]) {
  const recording = await record(scenario, repository);
  if (process.env.RECORDINGS) {
    await writeFile(join(process.env.RECORDINGS, `${name}.png`), recording.image, 'base64');
    await writeFile(join(process.env.RECORDINGS, `${name}.webm`), recording.video, 'base64');
  }
  expect(Buffer.from(recording.image, 'base64').subarray(1, 4).toString()).toBe('PNG');
  expect(Buffer.from(recording.video, 'base64').subarray(0, 4).toString('hex')).toBe('1a45dfa3');
  return recording;
}

it.concurrent('shows that a double click sends two payments', async () => {
  const { checks, used } = await show('double-click', { title: 'A double click pays twice.', browser: true, script: checkout("await click('Pay', 2);"), stubs });

  expect(checks).toEqual([{ label: 'A double click pays once', expected: '1', actual: '2', isMet: false, startMs: 0 }]);
  expect(used).toEqual(expect.arrayContaining(['src/components/checkout.tsx', 'src/price.ts']));
});

it.concurrent('shows if nothing is wrong', async () => {
  const { checks } = await show('one-click', { title: 'A click pays twice.', browser: true, script: checkout("await click('Pay');"), stubs });
  expect(checks).toMatchObject([{ actual: '1', isMet: true }]);
});

it.concurrent('shows a race without a page', async () => {
  const script = `
import { check, race, wait } from 'recorder';
import { buy } from '/repo/src/stock.ts';
let left = 1;
const store = { read: async () => { await wait(200); return left; }, write: async (n) => { await wait(200); left = n; } };
const sold = await race({ 'Customer A buys': () => buy(store), 'Customer B buys': () => buy(store) });
await check('One item is sold once', 1, sold.filter((one) => one === true).length);`;
  const { checks, used } = await show('stock', { title: 'Two customers can buy the last item.', browser: false, script, stubs: [] });

  expect(checks).toMatchObject([{ expected: '1', actual: '2', isMet: false }]);
  expect(used).toEqual(['src/stock.ts']);
});

it.concurrent('compares an error in place of a result', async () => {
  const script = `
import { check, run } from 'recorder';
import { formatPrice } from '/repo/src/price';
await check('A missing price is empty', '', await run('Format the price', () => formatPrice(undefined)));`;
  const { checks } = await show('error', { title: 'A missing price throws.', browser: false, script, stubs: [] });
  expect(checks).toMatchObject([{ actual: expect.stringContaining('TypeError: Cannot read'), isMet: false }]);
});

it.concurrent('shows a crash of the page', async () => {
  const script = `
import { check, crashes, render } from 'recorder';
import { Checkout } from '/repo/src/components/checkout';
await render(<Checkout />);
await check('The page opens without an error', 0, crashes().length);`;
  const { checks } = await show('crash', { title: 'An order without a total breaks the page.', browser: true, script, stubs });
  expect(checks).toMatchObject([{ expected: '0', actual: '1', isMet: false }]);
});

it.concurrent('shows several parts, and finds a button by a similar name', async () => {
  const script = checkout("await click('Pay now!'); await wait(900); await check('Pays', 1, calls('POST /api/pay')); await click('Pay');");
  const { checks } = await show('parts', { title: 'The page pays.', browser: true, script, stubs });
  expect(checks).toMatchObject([{ isMet: true, startMs: 0 }, { isMet: false, actual: '2' }]);
  expect(checks[1]!.startMs).toBeGreaterThan(1000);
});

it.concurrent('waits until a result is there, and replaces the text of a field', async () => {
  const script = `
import { check, click, render, server, type } from 'recorder';
import { useState } from 'react';
import { toast } from 'sonner';
function Search() {
  const [found, setFound] = useState('');
  return <><input aria-label="Name" /><button onClick={async () => {
    const response = await fetch('/api/find', { method: 'POST', body: JSON.stringify(document.querySelector('input').value) });
    setFound(await response.json());
  }}>Find</button><p>{found}</p></>;
}
server({ '/api/find': (name) => ({ delay: 900, body: 'Hello ' + name }) });
await render(<Search />);
toast.success('Saved');
await type('Name', 'Ann');
await type('Name', 'Bob');
await click('Find');
await check('Finds Bob', 'Hello Bob', () => document.querySelector('p').textContent);
await check('Shows a message', 'Saved', () => document.querySelector('[role=status]'));
await check('Reads an error', 'none', () => document.querySelector('h1').textContent);`;
  const { checks } = await show('search', { title: 'A search.', browser: true, script, stubs: [] });
  expect(checks).toMatchObject([{ isMet: true }, { isMet: true }, { isMet: false, actual: expect.stringContaining('TypeError') }]);
});

it.concurrent('has common packages', async () => {
  const script = `
import { check, click, render } from 'recorder';
import { useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cva } from 'class-variance-authority';
import { twMerge } from 'tailwind-merge';
import cn from 'classnames';
const look = cva('a', { variants: {} });
function Cart() {
  const [count, setCount] = useState(0);
  useRouter().refresh();
  return <Link href="/cart" id="cart" className={twMerge(look({ className: 'b' }), cn({ c: true, d: false }))} onClick={() => setCount(count + 1)}><ShoppingCart /> Cart {count}</Link>;
}
await render(<Cart />);
await click('Cart');
await check('Looks right', 'a b c', document.querySelector('#cart').className);
await check('Counts', 'Cart 1', document.querySelector('#cart').textContent.trim());`;
  const { checks } = await show('packages', { title: 'A cart.', browser: true, script, stubs: [] });
  expect(checks).toMatchObject([{ isMet: true }, { isMet: true }]);
});

it.concurrent.each([
  ['a missing package', checkout(''), 'src/components/checkout.tsx:2: Could not resolve "@vendor/analytics"', []],
  ['an error of the script', "throw new Error('Broken')", 'Error: Broken', stubs],
  ['a wrong name', checkout("await click('Buy');"), 'Nothing in the page is called "Buy". It has: "Pay', stubs],
  ['no check', 'export {}', 'without calling check()', stubs],
  ['no end', "import { wait } from 'recorder'; await wait(60_000)", 'did not end', stubs],
])('says why it cannot record: %s', async (_, script, message, known) => {
  await expect(record({ title: 'T', browser: true, script, stubs: known }, repository, 4000)).rejects.toThrow(message);
});
