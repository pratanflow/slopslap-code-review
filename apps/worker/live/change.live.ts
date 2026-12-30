import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { describeChange } from '../src/context/change.js';
import { collectInput } from '../src/context/review-input.js';
import { connectAi } from '../src/inference/connect-ai.js';
import type { InferenceClient, Usage } from '../src/inference/inference-client.js';
import { type ChangeScript, recordChange } from '../src/recordings/record-change.js';
import { Recorder } from '../src/recordings/recorder.js';
import { type ChangeFixture, compareFixture, openFixture } from '../test/fixtures/changes.js';
import { recordHere } from './record-here.js';

// Shows whether a model can write a script that shows a new feature, and what that costs. Set RECORDINGS to a folder to
// keep the videos.

const config = loadConfig(process.env);
const results: object[] = [];
afterAll(() => console.table(results));

const coupon: ChangeFixture = {
  id: 'coupon',
  files: {
    'src/components/cart.tsx': `'use client';

import { Tag } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/button';
import { applyCoupon } from '@/lib/coupon';

export function Cart({ items }: { items: { name: string; price: number }[] }) {
  const [code, setCode] = useState('');
  const [discount, setDiscount] = useState(0);
  const [error, setError] = useState('');
  const subtotal = items.reduce((sum, { price }) => sum + price, 0);

  async function apply() {
    const result = await applyCoupon(code);
    if (!result.ok) return setError('This code is not valid');
    setError('');
    setDiscount(result.percent);
    toast.success('Coupon applied');
  }

  return (
    <section className="mx-auto flex max-w-md flex-col gap-4 rounded-xl border bg-white p-6 shadow-sm">
      <h2 className="text-xl font-semibold tracking-tight text-zinc-900">Cart</h2>
      <ul>{items.map(({ name, price }) => <li key={name}>{name}: \${price.toFixed(2)}</li>)}</ul>
      <label>Coupon code <input value={code} onChange={(event) => setCode(event.target.value)} /></label>
      <Button onClick={apply}><Tag /> Apply</Button>
      {error && <p role="alert">{error}</p>}
      <p>Total: \${(subtotal * (1 - discount / 100)).toFixed(2)}</p>
    </section>
  );
}
`,
    'src/components/button.tsx':
      "import type { ComponentProps } from 'react';\nimport { cn } from '@/lib/cn';\nexport const Button = ({ className, ...props }: ComponentProps<'button'>) => <button className={cn('button', className)} {...props} />;\n",
    'src/lib/cn.ts':
      "import { clsx, type ClassValue } from 'clsx';\nimport { twMerge } from 'tailwind-merge';\nexport const cn = (...values: ClassValue[]) => twMerge(clsx(values));\n",
    'src/lib/coupon.ts': `import { api } from './api';

export async function applyCoupon(code: string): Promise<{ ok: true; percent: number } | { ok: false }> {
  const response = await api('/api/coupons/check', { code: code.trim().toUpperCase() });
  return response.ok ? { ok: true, percent: (await response.json()).percent } : { ok: false };
}
`,
    'src/lib/api.ts':
      "export const api = (path: string, body: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });\n",
  },
  changed: ['src/components/cart.tsx', 'src/lib/coupon.ts'],
};
const shipping: ChangeFixture = {
  id: 'shipping',
  files: {
    'src/shipping.ts': `import { database } from './database.js';

/** Orders of 50 or more ship for free. */
export async function shippingFor(orderId: string): Promise<number> {
  const order = await database.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error('Order not found');
  return order.total >= 50 ? 0 : 4.9;
}
`,
    'src/database.ts': "import { PrismaClient } from '@prisma/client';\nexport const database = new PrismaClient();\n",
  },
  changed: ['src/shipping.ts'],
};
const tasks: ChangeFixture = {
  id: 'tasks',
  files: {
    'src/task-list.tsx': `'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { cn } from './cn';
import type { Task } from './types';

const FILTERS = ['all', 'open', 'done'] as const;

export default function TaskList({ initial }: { initial: Task[] }) {
  const [tasks, setTasks] = useState(initial);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [title, setTitle] = useState('');
  const params = useSearchParams();
  const router = useRouter();
  useEffect(() => {
    if (params.get('filter') === 'done') setFilter('done');
  }, [params]);

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setTasks([...tasks, { id: String(tasks.length + 1), title: title.trim(), isDone: false }]);
    setTitle('');
  };
  const toggle = (id: string) => setTasks(tasks.map((task) => (task.id === id ? { ...task, isDone: !task.isDone } : task)));
  const shown = tasks.filter(({ isDone }) => filter === 'all' || isDone === (filter === 'done'));

  return (
    <main className="mx-auto max-w-lg space-y-4 rounded-2xl bg-white p-8 shadow-xl">
      <nav>
        {FILTERS.map((one) => (
          <button key={one} aria-pressed={filter === one} className={cn('px-3', filter === one && 'font-bold')} onClick={() => { setFilter(one); router.replace('?filter=' + one); }}>
            {one}
          </button>
        ))}
      </nav>
      <ul>
        {shown.map(({ id, title, isDone }) => (
          <li key={id}>
            <label><input type="checkbox" checked={isDone} onChange={() => toggle(id)} /> {title}</label>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p>Nothing here</p>}
      <form onSubmit={add}>
        <input placeholder="New task" value={title} onChange={(event) => setTitle(event.target.value)} />
        <button type="submit">Add</button>
      </form>
      <Link href="/help">Help</Link>
    </main>
  );
}
`,
    'src/cn.ts': "import { clsx, type ClassValue } from 'clsx';\nexport const cn = (...values: ClassValue[]) => clsx(values);\n",
    'src/types.ts': 'export interface Task {\n  id: string;\n  title: string;\n  isDone: boolean;\n}\n',
  },
  changed: ['src/task-list.tsx'],
};
/** It does not do what the author promises, so the recording must show that. */
const broken: ChangeFixture = {
  id: 'broken',
  files: {
    'src/points.ts': `export interface Purchase {
  total: number;
  isMember: boolean;
}

export function pointsFor({ total, isMember }: Purchase): number {
  const points = Math.floor(total / 10);
  return isMember && total > 100 ? points * 2 : points;
}
`,
  },
  changed: ['src/points.ts'],
};
const settings: ChangeFixture = { id: 'build-only', files: { 'vite.config.ts': 'export default { build: { minify: true } };\n' }, changed: ['vite.config.ts'] };

/** How often to repeat each one, because the answers of a model vary. */
const RUNS = Number(process.env.RUNS ?? 1);

it.concurrent.each(Array.from({ length: RUNS }, () => [
  [coupon, { title: 'Let customers use a coupon code in the cart', body: 'A valid code lowers the total by its percentage. A wrong code shows an error. The code also works in the mobile app.' }],
  [shipping, { title: 'ส่งฟรีเมื่อซื้อครบ 50', body: 'ออเดอร์ตั้งแต่ 50 ขึ้นไปไม่คิดค่าส่ง ต่ำกว่านั้นคิด 4.90' }],
  [tasks, { title: 'Filter tasks by status', body: 'Adds buttons to show all, open, or done tasks. An empty list says so.' }],
  [broken, { title: 'Double points for members', body: 'One point for every 10 spent. Members get double points from a total of 100.' }],
  [settings, { title: 'Make the build smaller', body: '' }],
] as const).flat())('shows a new feature: %o', async (fixture, text) => {
  const { signal } = new AbortController();
  const change = describeChange({ baseSha: 'base', headSha: 'head', files: compareFixture(fixture) });
  const input = await collectInput(change, openFixture(fixture), signal);
  const usage: Usage[] = [];
  const ai = connectAi(config.ai!);
  const client: Pick<InferenceClient, 'ask'> = {
    async ask(question, during) {
      const result = await ai.ask(question, during);
      usage.push(result.usage);
      return result;
    },
  };
  const problems: string[] = [];
  const recorder: Pick<Recorder, 'record'> = {
    async record(...given) {
      const answer = await (config.recorderImage ? new Recorder(config.recorderImage) : recordHere).record(...given);
      if ('error' in answer) problems.push(answer.error);
      return answer;
    },
  };
  const record = (previous: ChangeScript | null) => recordChange(text, input, config.ai!.reviewModel, client, recorder, previous, signal);
  const result = await record(null);

  const sum = (key: 'inputTokens' | 'outputTokens' | 'cost') => usage.reduce((total, one) => total + (one[key] ?? 0), 0);
  const isRecorded = 'recorded' in result;
  results.push({
    id: fixture.id,
    questions: usage.length,
    input: sum('inputTokens'),
    output: sum('outputTokens'),
    cost: sum('cost'),
    problems: problems.join(' / '),
    result: isRecorded
      ? JSON.stringify([result.title, result.recorded.checks.map(({ label, expected, actual }) => [label, expected, actual]), result.notShown])
      : result.failure,
  });
  if (fixture === settings) return expect([result, usage]).toEqual([{ failure: 'nothing' }, []]);
  if (!isRecorded) throw new Error(`Not recorded: ${JSON.stringify(result)}`);
  if (process.env.RECORDINGS) {
    await writeFile(join(process.env.RECORDINGS, `${fixture.id}.png`), result.recorded.image);
    await writeFile(join(process.env.RECORDINGS, `${fixture.id}.webm`), result.recorded.video);
    await writeFile(join(process.env.RECORDINGS, `${fixture.id}.json`), JSON.stringify({ ...result, recorded: result.recorded.checks }, null, 2));
  }
  const unmet = result.recorded.checks.filter(({ isMet }) => !isMet);
  if (fixture === broken) {
    expect(unmet.length, result.script.script).toBeGreaterThan(0);
    return;
  }
  expect(unmet, result.script.script).toEqual([]);
  // The same script shows the next revision without another question.
  const asked = usage.length;
  expect(await record(result)).toMatchObject({ isReused: true });
  expect(usage).toHaveLength(asked);
});
