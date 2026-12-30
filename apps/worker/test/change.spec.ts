import { type ComparedFile, GitHubApp, GitHubUnavailableError } from '@slopslap/backend';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config.js';
import { describeChange } from '../src/context/change.js';

const PATCH = '@@ -1 +1 @@\n-return 0;\n+return total / count;';
const file = (filename: string, fields: Partial<ComparedFile> = {}): ComparedFile => ({
  filename,
  status: 'modified',
  changes: 2,
  ...fields,
});
const describeFiles = (files: ComparedFile[]) => describeChange({ baseSha: 'base', headSha: 'a', files });

describe('FR-REVIEW-001: disclose what the review cannot see', () => {
  it('keeps readable files and names each one that is not', () => {
    expect(
      describeFiles([
        file('src/pay.ts', { patch: PATCH }),
        file('src/new-name.ts', { status: 'renamed', changes: 0, previous_filename: 'src/old-name.ts' }),
        file('data.json', { changes: 41_563 }),
        file('yarn.lock', { patch: PATCH }),
        file('logo.png', { status: 'added', changes: 0 }),
      ]),
    ).toEqual({
      baseSha: 'base',
      headSha: 'a',
      files: [
        { path: 'src/pay.ts', status: 'modified', patch: PATCH },
        { path: 'src/new-name.ts', previousPath: 'src/old-name.ts', status: 'renamed', patch: '' },
      ],
      skipped: [{ path: 'yarn.lock', patch: PATCH }],
      gaps: [
        { reason: 'diff-too-large', path: 'data.json' },
        { reason: 'generated-file', path: 'yarn.lock' },
        { reason: 'no-text-diff', path: 'logo.png' },
      ],
    });
  });

  it.each([
    [299, []],
    [300, [{ reason: 'file-limit' }]],
  ])('with %i listed files, reports the gaps %j', (count, gaps) => {
    const files = Array.from({ length: count }, (_, i) => file(`src/${i}.ts`, { patch: PATCH }));

    expect(describeFiles(files).gaps).toEqual(gaps);
  });
});

describe('GitHubApp: read one revision', () => {
  const github = new GitHubApp(loadConfig(process.env));
  const repository = { githubId: '1', installationId: '555' };

  /** Answer comparisons with the given response, and return the paths that were requested. */
  function stubComparison(status: number, body: object): string[] {
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/access_tokens')) return Response.json({ token: 't', permissions: {} }, { status: 201 });
      paths.push(pathname);
      return Response.json(body, { status });
    });
    return paths;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the change between two exact revisions, so a later commit stays outside', async () => {
    const files = [file('src/pay.ts', { patch: PATCH })];
    const paths = stubComparison(200, { merge_base_commit: { sha: 'fork-point' }, files });

    expect(await github.compare(repository, 'main-tip', 'reviewed')).toEqual({
      baseSha: 'fork-point',
      headSha: 'reviewed',
      files,
    });
    expect(paths).toEqual(['/repositories/1/compare/main-tip...reviewed']);
  });

  it('lists regular files only, and reads each by the ID of its content', async () => {
    const entry = { type: 'blob', mode: '100644', size: 3 };
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const { pathname } = new URL(url);
      if (pathname.endsWith('/access_tokens')) return Response.json({ token: 't', permissions: {} }, { status: 201 });
      paths.push(pathname);
      if (pathname.includes('/blobs/')) return Response.json({ content: Buffer.from('ไทย').toString('base64') });
      return Response.json({
        truncated: false,
        tree: [
          { ...entry, path: 'src/pay.ts', sha: 'blob-1' },
          { ...entry, path: 'src', type: 'tree', sha: 'tree-1' },
          { ...entry, path: 'link.ts', mode: '120000', sha: 'blob-2' },
          { ...entry, path: 'vendor', type: 'commit', sha: 'commit-1' },
        ],
      });
    });

    const revision = (await github.listFiles(repository, 'reviewed'))!;
    expect([...revision.sizes]).toEqual([['src/pay.ts', 3]]);
    expect(await revision.read('src/pay.ts')).toBe('ไทย');
    expect(paths).toEqual(['/repositories/1/git/trees/reviewed', '/repositories/1/git/blobs/blob-1']);
  });

  it('returns null for a revision that no longer exists, but not during an outage', async () => {
    stubComparison(404, {});
    expect(await github.compare(repository, 'main-tip', 'gone')).toBeNull();
    stubComparison(422, {});
    expect(await github.listFiles(repository, 'gone')).toBeNull();

    stubComparison(500, {});
    await expect(github.compare(repository, 'main-tip', 'a')).rejects.toThrow(GitHubUnavailableError);
  });
});
