import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { describeChange } from '../src/context/change.js';
import { collectInput } from '../src/context/review-input.js';
import { connectAi } from '../src/inference/connect-ai.js';
import type { InferenceClient, Usage } from '../src/inference/inference-client.js';
import type { DefectCandidate } from '../src/pipeline/candidate-prompt.js';
import { recordDefects } from '../src/recordings/record-defects.js';
import { type Recorded, Recorder } from '../src/recordings/recorder.js';
import { type ChangeFixture, compareFixture, missingGuard, openFixture } from '../test/fixtures/changes.js';

// Shows whether a model can write a script that makes a known defect visible. Set RECORDINGS to a folder to keep them.

const config = loadConfig(process.env);
const results: object[] = [];
afterAll(() => console.table(results));

/** The code is synthetic, so without an image it can run on this machine. Build the recorder first. */
const direct: Pick<Recorder, 'record'> = {
  async record(scenario, files) {
    const build = new URL('../../recorder/dist/record.js', import.meta.url).href;
    const { record } = await import(build);
    const folder = await mkdtemp(join(tmpdir(), 'recording-live-'));
    try {
      for (const [path, text] of files) {
        await mkdir(dirname(join(folder, path)), { recursive: true });
        await writeFile(join(folder, path), text);
      }
      const { image, video, ...rest } = await record(scenario, folder);
      return { ...rest, image: Buffer.from(image, 'base64'), video: Buffer.from(video, 'base64') };
    } catch (error) {
      return { error: (error as Error).message };
    } finally {
      await rm(folder, { recursive: true });
    }
  },
};

const doubleClick: ChangeFixture = {
  id: 'double-click',
  files: {
    'src/components/checkout.tsx': `'use client';

import { CreditCard } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/button';

export function Checkout({ order }: { order: { id: string; total: number } }) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  async function pay() {
    const response = await fetch(\`/api/orders/\${order.id}/payments\`, { method: 'POST' });
    setMessage(response.ok ? 'Payment received' : 'Payment failed');
    if (response.ok) router.refresh();
  }
  return (
    <section>
      <h2>Order {order.id}</h2>
      <p>Total: \${order.total}</p>
      <Button onClick={pay}><CreditCard /> Pay now</Button>
      <p role="status">{message}</p>
    </section>
  );
}
`,
    'src/components/button.tsx':
      "import type { ComponentProps } from 'react';\nimport { cn } from '@/lib/cn';\nexport const Button = ({ className, ...props }: ComponentProps<'button'>) => <button className={cn('button', className)} {...props} />;\n",
    'src/lib/cn.ts': "import { clsx, type ClassValue } from 'clsx';\nexport const cn = (...values: ClassValue[]) => clsx(values);\n",
  },
  changed: ['src/components/checkout.tsx'],
};
const lastItem: ChangeFixture = {
  id: 'last-item',
  files: {
    'src/stock.ts': `import { prisma } from './database.js';

export async function buy(productId: string, customerId: string) {
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product || product.stock < 1) throw new Error('Sold out');
  await prisma.product.update({ where: { id: productId }, data: { stock: product.stock - 1 } });
  return prisma.order.create({ data: { productId, customerId } });
}
`,
    'src/database.ts': "import { PrismaClient } from '@prisma/client';\nexport const prisma = new PrismaClient();\n",
  },
  changed: ['src/stock.ts'],
};

const defect = (path: string, line: number, claim: string, trigger: string, consequence: string): DefectCandidate => ({
  location: { path, startLine: line, endLine: line },
  category: 'concurrency',
  severity: 'high',
  claim,
  trigger,
  consequence,
  evidence: [],
  requirement: null,
  openQuestion: null,
});

it.concurrent.each([
  [doubleClick, defect('src/components/checkout.tsx', 12, 'Clicking Pay now twice pays the order twice.', 'A user clicks again before the first request ends.', 'The customer is charged twice.')],
  [lastItem, defect('src/stock.ts', 4, 'Two customers can buy the last item.', 'Both buy at the same time.', 'More items are sold than exist.')],
  [missingGuard, defect('src/latest.ts', 5, 'The function throws for a customer without orders.', 'The list is empty.', 'New customers see an error.')],
] as const)('shows a known defect: %o', async (fixture, candidate) => {
  const { signal } = new AbortController();
  const change = describeChange({ baseSha: 'base', headSha: 'head', files: compareFixture(fixture) });
  const input = await collectInput(change, openFixture(fixture), signal);
  const usage: Usage[] = [];
  let saved: { script: { script: string; stubs: object[] }; recorded: Recorded } | undefined;
  const checkpoints = {
    meter: (client: Pick<InferenceClient, 'ask'>): Pick<InferenceClient, 'ask'> => ({
      async ask(question, during) {
        const result = await client.ask(question, during);
        usage.push(result.usage);
        return result;
      },
    }),
    findUnrecorded: async () => [{ id: fixture.id, candidate }],
    saveRecording: async (_: string, script: any, recorded: Recorded) => {
      saved = { script, recorded };
    },
  };
  const recorder = config.recorderImage ? new Recorder(config.recorderImage) : direct;
  await recordDefects(input, config.ai!.reviewModel, connectAi(config.ai!), checkpoints, recorder, signal);

  const sum = (key: 'inputTokens' | 'outputTokens' | 'cost') => usage.reduce((total, one) => total + (one[key] ?? 0), 0);
  results.push({
    id: fixture.id,
    questions: usage.length,
    input: sum('inputTokens'),
    output: sum('outputTokens'),
    cost: sum('cost'),
    checks: JSON.stringify(saved?.recorded.checks.map(({ label, expected, actual }) => [label, expected, actual])),
  });
  if (process.env.RECORDINGS && saved) {
    await writeFile(join(process.env.RECORDINGS, `${fixture.id}.png`), saved.recorded.image);
    await writeFile(join(process.env.RECORDINGS, `${fixture.id}.webm`), saved.recorded.video);
    await writeFile(join(process.env.RECORDINGS, `${fixture.id}.json`), JSON.stringify(saved.script, null, 2));
  }
  expect(saved?.recorded.checks.some(({ isMet }) => !isMet)).toBe(true);
});
