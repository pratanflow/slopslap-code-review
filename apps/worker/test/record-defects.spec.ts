import { PrismaService, type Review } from '@slopslap/backend';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import type { ReviewInput } from '../src/context/review-input.js';
import { InferenceError, type Question } from '../src/inference/inference-client.js';
import { recordDefects } from '../src/recordings/record-defects.js';
import { describeRun, type Recorded, Recorder, RecorderError } from '../src/recordings/recorder.js';
import { ReviewCheckpoints } from '../src/reviews/review-checkpoints.js';
import { defect } from './fixtures/findings.js';
import { usage } from './fixtures/scripted-model.js';

const prisma = new PrismaService(loadConfig(process.env));
const path = 'src/pay.ts';
const input: ReviewInput = {
  baseSha: 'base',
  headSha: 'head',
  bundles: [{ files: [{ path, status: 'added', patch: '' }], project: [], related: ['src/check.ts'], callers: [], available: ['src/rules.ts'], nearby: [] }],
  sources: new Map([
    [path, 'export const pay = 1;'],
    ['src/check.ts', 'export const check = 2;'],
  ]),
  skipped: [],
  notes: [],
  gaps: [],
  readAvailable: async () => "import { z } from 'zod'; import { useState } from 'react'; export const rule = 3;",
  findName: async () => [],
};
const script = { impossible: null, browser: true, script: "import '/repo/src/pay.ts'", stubs: [{ specifier: 'x', code: 'export {}' }] };
const recorded: Recorded = {
  checks: [{ label: 'Pays once', expected: '1', actual: '2', isMet: false, startMs: 0 }],
  used: [path],
  image: new Uint8Array([1]),
  video: new Uint8Array([2, 3]),
};

let review: Review;
let asked: string[];
let answers: (object | Error)[];
let recordings: { title: string; files: string[] }[];
let results: (Recorded | { error: string } | Error)[];

const client = {
  async ask<T>({ content, answer }: Question<T>) {
    asked.push(content);
    const next = answers.shift() ?? script;
    if (next instanceof Error) throw next;
    return { answer: answer.parse(next), usage: usage() };
  },
};
const recorder: Pick<Recorder, 'record'> = {
  async record({ title }, files) {
    recordings.push({ title, files: [...files.keys()] });
    const next = results.shift() ?? recorded;
    if (next instanceof Error) throw next;
    return next;
  },
};
const start = (signal = new AbortController().signal) =>
  recordDefects(input, 'lab/model', client, new ReviewCheckpoints(prisma, review), recorder, signal);
const save = (candidates: object[]) =>
  prisma.reviewedBundle.create({
    data: {
      reviewId: review.id,
      key: 'k',
      paths: [path],
      gaps: [],
      unsupported: 0,
      promptVersion: 'p',
      findings: { create: candidates.map((one, position) => ({ position, kind: 'defect', outcome: 'valid', ...one }) as never) },
    },
    include: { findings: { orderBy: { position: 'asc' } } },
  });

beforeEach(async () => {
  [asked, answers, recordings, results] = [[], [], [], []];
  await prisma.repository.deleteMany();
  const repository = { create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' } };
  review = await prisma.review.create({
    data: { headSha: 'head', status: 'running', attempts: 1, pullRequest: { create: { number: 7, repository } } },
  });
});
afterAll(() => prisma.$disconnect());

describe('FR-VERIFY-003: record confirmed defects', () => {
  it('saves what happened, once', async () => {
    const { findings } = await save([{ candidate: defect('high') }]);
    await start();
    await start();

    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('export const pay = 1;');
    // The model does not see the file that needs this package, only its name.
    expect(asked[0]).toContain('=== Packages in the used code ===\n"zod"\n');
    expect(asked[0]).not.toContain('export const rule');
    // The recorder also gets what the related files import.
    expect(recordings).toEqual([{ title: 'A high problem.', files: [path, 'src/check.ts', 'src/rules.ts'] }]);
    const saved = await prisma.findingRecording.findMany();
    expect(saved).toMatchObject([{ findingId: findings[0]!.id, isReproduced: true, checks: recorded.checks, script: script.script }]);
    expect([...saved[0]!.video]).toEqual([2, 3]);
    expect(await prisma.inferenceUsage.findMany()).toMatchObject([{ stage: 'recording', promptVersion: 'recording-1' }]);
  });

  it('records only the most severe confirmed defects that it can run', async () => {
    await save([
      ...(['low', 'medium', 'critical', 'high'] as const).map((severity) => ({ candidate: defect(severity) })),
      { candidate: defect('critical', 'Refuted.'), outcome: 'invalid' },
      { candidate: defect('critical', 'Open.'), outcome: 'unresolved' },
      { candidate: { ...defect('critical', 'Python.'), location: { path: 'a.py', startLine: 1, endLine: 1 } } },
    ]);
    await start();
    expect(recordings.map(({ title }) => title).sort()).toEqual(['A critical problem.', 'A high problem.', 'A medium problem.']);
  });

  it('says if the defect did not happen, without changing the verdict', async () => {
    await save([{ candidate: defect('high') }]);
    const nothing = { ...recorded, checks: [{ label: 'Pays once', expected: '1', actual: '1', isMet: true, startMs: 0 }] };
    results = [nothing, nothing];
    await start();
    expect(asked[1]).toContain('Every check found what it expected.');
    expect(await prisma.findingRecording.findFirst()).toMatchObject({ isReproduced: false });
    expect(await prisma.finding.findFirst()).toMatchObject({ outcome: 'valid' });
  });

  it('keeps looking if only the script was wrong', async () => {
    await save([{ candidate: defect('high') }]);
    results = [{ ...recorded, checks: [{ label: 'Pays once', expected: '1', actual: '1', isMet: true, startMs: 0 }] }];
    await start();
    expect(await prisma.findingRecording.findFirst()).toMatchObject({ isReproduced: true });
  });

  it('lets the model correct its script once', async () => {
    await save([{ candidate: defect('high') }]);
    results = [{ error: 'Could not resolve "stripe"' }];
    await start();
    expect(asked[1]).toContain('Could not resolve \\"stripe\\"');
    expect(await prisma.findingRecording.count()).toBe(1);
  });

  it('never saves a recording that did not run the code of the defect', async () => {
    await save([{ candidate: defect('high') }]);
    results = [{ ...recorded, used: ['src/check.ts'] }, { ...recorded, used: [] }];
    await start();
    expect(asked).toHaveLength(2);
    expect(await prisma.findingRecording.count()).toBe(0);
  });

  it.each([
    ['the model says that it is impossible', [{ ...script, impossible: 'Needs a database.', script: '' }], []],
    ['the model does not answer', [new InferenceError('No.')], []],
    ['the sandbox does not work', [], [new RecorderError('No.')]],
  ])('finishes the review without a recording if %s', async (_, given, broken) => {
    await save([{ candidate: defect('high') }]);
    [answers, results] = [[...given], [...broken]];
    await start();
    expect(await prisma.findingRecording.count()).toBe(0);
  });

  it('stops if the review was cancelled', async () => {
    await save([{ candidate: defect('high') }]);
    await expect(start(AbortSignal.abort(new Error('Cancelled')))).rejects.toThrow('Cancelled');
  });

  it('keeps the recording if another review continues this one', async () => {
    await save([{ candidate: defect('high') }]);
    await start();
    const next = await prisma.review.create({
      data: { headSha: 'head', status: 'running', attempts: 1, pullRequestId: review.pullRequestId },
    });
    const { keyOf } = await import('../src/reviews/review-checkpoints.js');
    await prisma.reviewedBundle.updateMany({ data: { key: keyOf(input.bundles[0]!, 'base') } });
    await new ReviewCheckpoints(prisma, next).reuse(review.id, input);
    expect(await prisma.findingRecording.count()).toBe(2);
  });
});

describe('NFR-SEC-010: sandbox', () => {
  it('gives the container neither a network nor rights', () => {
    const args = describeRun('image', 'name', '/tmp/x').join(' ');
    for (const part of ['--network none', '--cap-drop ALL', 'no-new-privileges', '--read-only', '--user 1000:1000', '--memory 1g', '--pids-limit', 'readonly']) {
      expect(args).toContain(part);
    }
    expect(args).not.toMatch(/--env|-e |docker\.sock|--privileged/);
  });

  it('says that the sandbox failed, without the code', async () => {
    const files = new Map([['../outside.ts', 'x'], [path, 'SECRET']]);
    const scenario = { ...script, title: 'T' };
    await expect(new Recorder('slopslap-missing:none').record(scenario, files, new AbortController().signal)).rejects.toThrow(
      new RecorderError('The recorder did not work.'),
    );
  });
});
