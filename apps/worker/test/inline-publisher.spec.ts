import { type Attempt, GitHubApp, GitHubUnavailableError, PrismaService } from '@slopslap/backend';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import type { DefectCandidate } from '../src/pipeline/candidate-prompt.js';
import { InlinePublisher } from '../src/reports/inline-publisher.js';
import { advisory, defect } from './fixtures/findings.js';

interface Comment {
  id: number;
  body: string;
  path: string;
  line: number | null;
  start_line: number | null;
  user: { type: string };
}

const config = loadConfig(process.env);
const prisma = new PrismaService(config);
const { signal } = new AbortController();
/** Shows lines 4 to 6 and 20 of the new version. */
const patch = '@@ -4,2 +4,3 @@\n check();\n+const a = total / count;\n+return a;\n-gone\n@@ -19 +20 @@\n-old\n+last();';

let comments: Comment[];
let requests: any[];
/** What GitHub does with the next new comments. */
let behavior: 'normal' | 'loses the answer' | 'rejects the lines';

beforeEach(async () => {
  comments = [];
  requests = [];
  behavior = 'normal';
  await prisma.repository.deleteMany();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/access_tokens')) return Response.json({ token: 't', permissions: {} }, { status: 201 });
    if (pathname !== '/repositories/1/pulls/7/comments') return Response.json({}, { status: 404 });
    if (init.method === 'GET') {
      const [page, size] = [Number(searchParams.get('page')), Number(searchParams.get('per_page'))];
      return Response.json(comments.slice((page - 1) * size, page * size));
    }
    const content = JSON.parse(String(init.body));
    requests.push(content);
    if (behavior === 'rejects the lines') return Response.json({}, { status: 422 });
    const comment = { start_line: null, ...content, id: 5000 + comments.length, user: { type: 'Bot' } };
    comments.push(comment);
    if (behavior === 'loses the answer') throw new TypeError('fetch failed');
    return Response.json(comment, { status: 201 });
  });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => prisma.$disconnect());

const at = (startLine: number, endLine: number, changes: Partial<DefectCandidate> = {}, path = 'src/pay.ts') => ({
  ...defect('high'),
  location: { path, startLine, endLine },
  ...changes,
});
const valid = (candidate: object, kind = 'defect') => ({ kind, candidate, outcome: 'valid', evidence: [] });

async function startReview(findings: object[], headSha = 'head'): Promise<Attempt> {
  const repository = await prisma.repository.upsert({
    where: { githubId: '1' },
    update: {},
    create: { githubId: '1', installationId: '555', owner: 'acme', name: 'repo-1' },
  });
  const pullRequest = await prisma.pullRequest.upsert({
    where: { repositoryId_number: { repositoryId: repository.id, number: 7 } },
    update: {},
    create: { repositoryId: repository.id, number: 7 },
  });
  const bundle = { key: 'k', paths: ['src/pay.ts'], gaps: [], unsupported: 0, promptVersion: 'p' };
  return prisma.review.create({
    data: {
      headSha,
      status: 'running',
      attempts: 1,
      pullRequestId: pullRequest.id,
      bundles: { create: { ...bundle, findings: { create: findings.map((finding, position) => ({ position, ...finding }) as any) } } },
    },
  });
}

// Like a new process, it remembers nothing.
const publish = (attempt: Attempt, diff = patch, during = signal) =>
  new InlinePublisher(prisma, new GitHubApp(config)).publish(
    attempt,
    { bundles: [{ files: [{ path: 'src/pay.ts', status: 'modified', patch: diff }], project: [], related: [], callers: [], available: [], nearby: [] }] },
    during,
  );
const review = async (findings: object[], diff = patch) => publish(await startReview(findings), diff);
const savedIds = async (reviewId: string) =>
  (await prisma.finding.findMany({ where: { bundle: { reviewId } }, orderBy: { position: 'asc' } })).map((finding) => finding.inlineCommentId);

describe('FR-REPORT-002: choose what gets an inline comment', () => {
  it('comments on Critical and High defects only', async () => {
    const attempt = await startReview([
      ...(['low', 'high', 'medium', 'critical'] as const).map((severity) => valid(at(5, 5, { severity, claim: `Is ${severity}.` }))),
      { ...valid(at(5, 5)), outcome: 'unresolved' },
      { ...valid(at(5, 5)), outcome: 'invalid' },
      valid(advisory('Advice.'), 'advisory'),
    ]);
    await publish(attempt);

    expect(comments.map(({ body }) => body)).toEqual([
      expect.stringContaining('**High defect:** Is high.'),
      expect.stringContaining('**Critical defect:** Is critical.'),
    ]);
    expect(requests[0]).toMatchObject({ commit_id: 'head', path: 'src/pay.ts', line: 5, side: 'RIGHT' });
    expect(requests[0]).not.toHaveProperty('start_line');
    expect(await savedIds(attempt.id)).toEqual([null, '5000', null, '5001', null, null, null]);
  });

  it('FR-VERIFY-003: says that a recording shows the defect', async () => {
    const checks = [{ label: 'Pays once', expected: '1', actual: '2', isMet: false }];
    const recording = { isReproduced: true, checks, script: '', stubs: [], image: new Uint8Array(), video: new Uint8Array() };
    await review([{ ...valid(at(5, 5)), recording: { create: recording } }]);
    expect(comments[0]!.body).toContain('Reproduced in a test: Pays once. Expected 1, observed 2.');
  });

  it.each([
    ['several lines', 5, 6, { start_line: 5, line: 6 }],
    ['the shown part of a longer range', 1, 5, { start_line: 4, line: 5 }],
    ['the first of two shown parts', 6, 20, { line: 6 }],
  ])('marks %s', async (_, start, end, expected) => {
    await review([valid(at(start, end))]);
    expect(requests).toMatchObject([expected]);
  });

  it.each([
    ['lines outside the diff', at(10, 12)],
    ['a file outside the diff', at(5, 5, {}, 'src/other.ts')],
  ])('writes nothing for %s', async (_, candidate) => {
    await review([valid(candidate)]);
    expect(requests).toEqual([]);
  });

  it('continues if GitHub does not accept the lines', async () => {
    behavior = 'rejects the lines';
    const attempt = await startReview([valid(at(5, 5)), valid(at(20, 20))]);
    await publish(attempt);

    expect(requests).toHaveLength(2);
    expect(await savedIds(attempt.id)).toEqual([null, null]);
  });
});

describe('FR-REPORT-002: do not repeat a comment', () => {
  it('keeps the discussion if a later review words, sorts, or places the defect differently', async () => {
    await review([valid(at(5, 5))]);
    const again = await startReview([valid(at(4, 6, { claim: 'Other words.', category: 'logic', severity: 'critical' }))]);
    await publish(again);

    expect(comments).toHaveLength(1);
    expect(await savedIds(again.id)).toEqual(['5000']);
  });

  it('comments on a second defect in the same lines, once', async () => {
    const [first, second] = [at(5, 5), at(5, 5, { category: 'security' })];
    await review([valid(first)]);
    await review([valid(second), valid(first)]);
    await review([valid(second), valid(first)]);

    expect(comments.map(({ body }) => /inline (\S+)/.exec(body)![1])).toEqual(['edge-case', 'security']);
  });

  it('comments on the same kind of defect in other lines', async () => {
    await review([valid(at(5, 5))]);
    await review([valid(at(20, 20))]);
    expect(comments).toHaveLength(2);
  });

  it('follows lines that moved', async () => {
    await review([valid(at(5, 5))]);
    const moved = patch.replace('+4,3', '+34,3');
    // GitHub moves the comment, or loses track of it.
    comments[0]!.line = 35;
    await review([valid(at(35, 35))], moved);
    comments[0]!.line = null;
    await review([valid(at(35, 35))], moved);
    expect(comments).toHaveLength(1);

    // The code itself changed, so the old comment is about something else.
    await review([valid(at(35, 35))], moved.replace('total / count', 'total / size'));
    expect(comments).toHaveLength(2);
  });

  it('NFR-REL-006: finds a comment again if the answer of GitHub was lost', async () => {
    // It is not on the first page.
    comments = Array.from({ length: 100 }, (_, id) => ({ id, body: 'Hi', path: 'src/pay.ts', line: 5, start_line: null, user: { type: 'User' } }));
    const attempt = await startReview([valid(at(5, 5)), valid(at(20, 20))]);
    behavior = 'loses the answer';
    await expect(publish(attempt)).rejects.toBeInstanceOf(GitHubUnavailableError);
    behavior = 'normal';
    await publish(attempt);

    expect(comments).toHaveLength(102);
    expect(await savedIds(attempt.id)).toEqual(['5100', '5101']);
  });

  it('does not mistake a copy that a person wrote for its own comment', async () => {
    await review([valid(at(5, 5))]);
    comments[0]!.user.type = 'User';
    await review([valid(at(5, 5))]);
    expect(comments).toHaveLength(2);
  });

  it('does not write a comment again that this review or the one it continues already has', async () => {
    const attempt = await startReview([{ ...valid(at(5, 5)), inlineCommentId: '77' }]);
    await publish(attempt);
    expect(requests).toEqual([]);
  });
});

describe('FR-PR-003: write nothing for a review that is over', () => {
  it('stops if the review was cancelled', async () => {
    const attempt = await startReview([valid(at(5, 5))]);
    await prisma.review.updateMany({ data: { status: 'cancelled' } });
    await publish(attempt);
    expect(requests).toEqual([]);
  });

  it('stops between two comments', async () => {
    const abort = new AbortController();
    const attempt = await startReview([valid(at(5, 5)), valid(at(20, 20))]);
    vi.spyOn(prisma.finding, 'updateMany').mockImplementationOnce((() => abort.abort()) as any);
    await expect(publish(attempt, patch, abort.signal)).rejects.toThrow();
    expect(requests).toHaveLength(1);
  });
});

it('shows hostile text as text', async () => {
  const bad = '--> @octocat ![](https://evil.test)';
  await review([{ ...valid(at(5, 5, { claim: bad, trigger: bad, consequence: bad })), evidence: [{ path: 'src/pay.ts', startLine: 5, endLine: 5, observation: bad }] }]);

  expect(comments[0]!.body.split('\n')[0]).toMatch(/^<!-- slopslap:inline edge-case [0-9a-f]{16} -->$/);
  expect(comments[0]!.body).not.toMatch(/@octocat|https:\/\/evil|(?<!\\)!\[/);
});

it('FR-FEEDBACK-002: adds no comment for a dismissed defect', async () => {
  const attempt = await startReview([valid(at(5, 5)), valid(at(20, 20))]);
  const { id: findingId } = await prisma.finding.findFirstOrThrow({ where: { position: 0 } });
  await prisma.findingDismissal.create({ data: { findingId, originId: findingId } });
  await publish(attempt);

  expect(await savedIds(attempt.id)).toEqual([null, expect.any(String)]);
});
