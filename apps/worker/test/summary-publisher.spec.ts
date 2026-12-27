import { type Attempt, GitHubApp, GitHubRejectedError, GitHubUnavailableError, PrismaService } from '@slopslap/backend';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { SUMMARY_MARKER } from '../src/reports/summary.js';
import { SummaryPublisher } from '../src/reports/summary-publisher.js';
import { SummaryUpdates } from '../src/reports/summary-updates.js';
import type { Coverage } from '../src/reviews/coverage.js';
import { advisory, defect, divisionLine } from './fixtures/findings.js';

interface Comment {
  id: number;
  body: string;
  performed_via_github_app: { id: number } | null;
}

const config = loadConfig(process.env);
const prisma = new PrismaService(config);
const coverage: Coverage = { status: 'completed', filesTotal: 1, filesReviewed: 1, gaps: [] };
const evidence = [{ ...divisionLine, observation: 'Divides by count.' }];

/** The comments of pull request 7. */
let comments: Comment[];
let writes: string[];
/** GitHub saves the next new comment, but its answer is lost. */
let losesAnswer: boolean;

beforeEach(async () => {
  comments = [];
  writes = [];
  losesAnswer = false;
  await prisma.repository.deleteMany();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/access_tokens')) {
      return Response.json({ token: 't', permissions: { pull_requests: 'write' } }, { status: 201 });
    }
    if (init.method !== 'GET') writes.push(`${init.method} ${pathname}`);
    if (pathname === '/repositories/1/issues/7/comments') {
      if (init.method === 'GET') {
        const [page, size] = [Number(searchParams.get('page')), Number(searchParams.get('per_page'))];
        return Response.json(comments.slice((page - 1) * size, page * size));
      }
      const comment = { id: 1000 + comments.length, ...JSON.parse(String(init.body)), performed_via_github_app: { id: 1 } };
      comments.push(comment);
      if (losesAnswer) throw new TypeError('fetch failed');
      return Response.json(comment, { status: 201 });
    }
    const comment = comments.find(({ id }) => pathname === `/repositories/1/issues/comments/${id}`);
    if (!comment) return Response.json({}, { status: 404 });
    Object.assign(comment, JSON.parse(String(init.body)));
    return Response.json(comment);
  });
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => prisma.$disconnect());

// Like a new process, it remembers nothing.
const publish = (attempt: Attempt, result = coverage) =>
  new SummaryPublisher(prisma, new GitHubApp(config), config).publish(attempt, result);
const savedId = async () => (await prisma.pullRequest.findFirstOrThrow()).summaryCommentId;

/** Save a running review of pull request 7. */
async function startReview(headSha: string, findings: object[] = []): Promise<Attempt> {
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

it('FR-REPORT-001: updates one summary with the latest revision and its counts', async () => {
  await publish(await startReview('first', [{ kind: 'defect', candidate: defect('high'), outcome: 'valid', evidence }]));
  expect(comments).toHaveLength(1);
  expect(comments[0]!.body).toContain('**1 confirmed defect**');
  expect(await savedId()).toBe('1000');

  const second = await startReview('second');
  await publish(second);
  expect(comments).toHaveLength(1);
  expect(comments[0]!.body).toContain('`second`');
  const { id: repositoryId } = await prisma.repository.findFirstOrThrow();
  expect(comments[0]!.body).toContain(`(<http://localhost:3001/repositories/${repositoryId}/reviews/${second.id}>)`);
  expect(comments[0]!.body).not.toContain('first');
  expect(comments[0]!.body).toContain('**0 confirmed defects**');
});

it('FR-VERIFY-001: shows only confirmed and open claims, each in its own category', async () => {
  await publish(
    await startReview('a', [
      { kind: 'defect', candidate: defect('high', 'Confirmed.'), outcome: 'valid', evidence },
      { kind: 'defect', candidate: defect('high', 'Refuted.'), outcome: 'invalid', evidence },
      { kind: 'defect', candidate: defect('high', 'Unchecked.'), failure: 'unusable' },
      { kind: 'defect', candidate: defect('high', 'Open.'), outcome: 'unresolved', evidence, question: 'Who calls this?' },
      { kind: 'advisory', candidate: advisory('Advice.'), outcome: 'valid', evidence },
    ]),
  );

  const { body } = comments[0]!;
  expect(body).toContain('**1 confirmed defect** (1 high), 1 advisory, 1 question');
  expect(body).toMatch(/### Confirmed defects[^]*Confirmed\.[^]*### Needs Human[^]*Open\.[^]*Who calls this\?[^]*Advice\./);
  expect(body).not.toMatch(/Refuted|Unchecked/);
});

it('replaces a deleted summary once', async () => {
  await publish(await startReview('a'));
  comments = [];
  await publish(await startReview('b'));
  await publish(await startReview('c'));

  expect(comments).toHaveLength(1);
  expect(comments[0]!.body).toContain('`c`');
});

it('NFR-REL-006: finds the summary again if the answer of GitHub was lost', async () => {
  // It is not on the first page.
  comments = Array.from({ length: 100 }, (_, id) => ({ id, body: 'Hi', performed_via_github_app: null }));
  const attempt = await startReview('a');
  losesAnswer = true;
  await expect(publish(attempt)).rejects.toBeInstanceOf(GitHubUnavailableError);
  expect(await savedId()).toBeNull();

  losesAnswer = false;
  await publish(attempt);
  expect(comments).toHaveLength(101);
  expect(await savedId()).toBe('1100');
});

it('never changes a comment that someone else wrote', async () => {
  const body = `${SUMMARY_MARKER}\nNot from Slopslap`;
  comments = [
    { id: 1, body, performed_via_github_app: null },
    { id: 2, body, performed_via_github_app: { id: 99 } },
  ];
  await publish(await startReview('a'));

  expect(comments.slice(0, 2).map((comment) => comment.body)).toEqual([body, body]);
  expect(comments).toHaveLength(3);
});

it.each([
  ['cancelled', { status: 'cancelled' as const }],
  ['given to another worker', { attempts: 2 }],
])('FR-PR-003: writes nothing for a review that was %s', async (_, data) => {
  const attempt = await startReview('a');
  await prisma.review.updateMany({ data });

  expect(await publish(attempt)).toBe(false);
  expect(writes).toEqual([]);
});

describe('FR-FEEDBACK-002: correct the summary after a dismissal', () => {
  const now = new Date('2027-01-01T10:00:00Z');
  const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);
  const both = [
    { kind: 'defect', candidate: defect('high', 'First.'), outcome: 'valid', evidence },
    { kind: 'defect', candidate: defect('medium', 'Second.'), outcome: 'valid', evidence },
  ];
  const publisher = () => new SummaryPublisher(prisma, new GitHubApp(config), config);
  const update = (time = now, summaries = publisher()) => new SummaryUpdates(prisma, summaries).run(time);
  const request = (summaryDueAt = now) => prisma.pullRequest.updateMany({ data: { summaryDueAt } });
  const dueAt = async () => (await prisma.pullRequest.findFirstOrThrow()).summaryDueAt;

  /** Save a review whose summary is on GitHub. */
  async function publishReview(headSha: string, findings: object[]): Promise<string> {
    const attempt = await startReview(headSha, findings);
    await publish(attempt);
    const end = { status: 'completed', outcome: 'completed', filesTotal: 1, filesReviewed: 1, gaps: [] } as const;
    await prisma.review.update({ where: { id: attempt.id }, data: { ...end, analyzedAt: now, publishedAt: now } });
    writes = [];
    return attempt.id;
  }
  async function dismiss(claim: string): Promise<void> {
    const { id: findingId } = await prisma.finding.findFirstOrThrow({ where: { candidate: { path: ['claim'], equals: claim } } });
    await prisma.findingDismissal.create({ data: { findingId, originId: findingId, note: 'Private.' } });
    await request();
  }

  it('removes a dismissed finding from the counts, and adds it again after a reversal', async () => {
    await publishReview('a', both);
    await dismiss('First.');
    await update();

    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain('**1 confirmed defect** (1 medium)');
    expect(comments[0]!.body).not.toMatch(/First|Private/);
    expect(await dueAt()).toBeNull();

    await prisma.findingDismissal.deleteMany();
    await request();
    await update();
    expect(comments[0]!.body).toContain('**2 confirmed defects** (1 high, 1 medium)');
    expect(comments).toHaveLength(1);
  });

  it('changes nothing without a request, or while the repository is disconnected', async () => {
    await publishReview('a', both);
    await update();
    await request();
    await prisma.repository.updateMany({ data: { disconnectedAt: now } });
    await update();

    expect(writes).toEqual([]);
    expect(await dueAt()).toEqual(now);
  });

  it('shows the latest published review, even if an older one was dismissed', async () => {
    await publishReview('a', both);
    await publishReview('b', both.slice(1));
    await dismiss('First.');
    await update();

    expect(comments[0]!.body).toContain('`b`');
    expect(comments[0]!.body).toContain('**1 confirmed defect**');
  });

  it('waits while a newer review publishes its own summary', async () => {
    await publishReview('a', both);
    const next = await startReview('b');
    const result = { outcome: 'completed', filesTotal: 1, filesReviewed: 1, gaps: [] } as const;
    await prisma.review.update({ where: { id: next.id }, data: { ...result, analyzedAt: now } });
    await dismiss('First.');
    await update();

    expect(writes).toEqual([]);
    expect(await dueAt()).toEqual(later(60));
  });

  it('does not bring back a summary that someone deleted', async () => {
    await publishReview('a', both);
    comments = [];
    await dismiss('First.');
    await update();

    expect(comments).toEqual([]);
    expect(await dueAt()).toBeNull();
  });

  it('writes again if a finding was dismissed during the write', async () => {
    await publishReview('a', both);
    await dismiss('First.');
    const answer = globalThis.fetch;
    let isFirst = true;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const response = await answer(url, init);
      if (init.method === 'PATCH' && isFirst) {
        isFirst = false;
        await dismiss('Second.');
      }
      return response;
    });
    await update();

    expect(comments[0]!.body).toContain('**0 confirmed defects**');
  });

  it('keeps a request that arrives during the work', async () => {
    await publishReview('a', both);
    await request();
    await update(now, { refresh: async () => (await request(later(5)), true) } as unknown as SummaryPublisher);

    expect(await dueAt()).toEqual(later(5));
  });

  it.each([
    ['tries again after an outage', new GitHubUnavailableError('Down'), later(300)],
    ['waits as long as GitHub asks', new GitHubUnavailableError('Limit', { retryAfterMs: 1_800_000 }), later(1800)],
    ['stops if GitHub refuses', new GitHubRejectedError('No'), null],
    ['tries again after another failure', new Error('Bug'), later(60)],
  ])('%s', async (_, error, expected) => {
    await publishReview('a', both);
    await request();
    await update(now, { refresh: () => Promise.reject(error) } as unknown as SummaryPublisher);

    expect(await dueAt()).toEqual(expected);
  });

  it('lets one of two workers do the work', async () => {
    await publishReview('a', both);
    await request();
    const refresh = vi.fn(async () => true);
    const summaries = { refresh } as unknown as SummaryPublisher;
    await Promise.all([update(now, summaries), update(now, summaries)]);

    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
