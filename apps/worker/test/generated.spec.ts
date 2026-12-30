import { describe, expect, it, vi } from 'vitest';
import { describeChange } from '../src/context/change.js';
import { hashContext } from '../src/context/context-hash.js';
import { isGenerated } from '../src/context/generated.js';
import { compareWithLock, locateLockFile } from '../src/context/lock-file.js';
import { collectInput } from '../src/context/review-input.js';
import { describeBundle } from '../src/pipeline/describe-bundle.js';
import { measureCoverage } from '../src/reviews/coverage.js';
import { compareFixture, openFixture } from './fixtures/changes.js';

const { signal } = new AbortController();

/** Collect the input of a change to a small repository. */
async function collect(files: Record<string, string>, changed: string[], limits: { sizes?: Map<string, number> } = {}) {
  const fixture = { id: 'inline', files, changed };
  const change = describeChange({ baseSha: 'base', headSha: 'a', files: compareFixture(fixture) });
  const revision = openFixture(fixture);
  const read = vi.fn(revision.read);
  return { input: await collectInput(change, { ...revision, ...limits, read }, signal), read };
}
const lockOf = (packages: object) => JSON.stringify({ lockfileVersion: 3, packages });
const manifest = '{\n  "dependencies": {\n    "left-pad": "^2.0.0",\n    "zod": "^4.0.0"\n  }\n}\n';

describe('FR-REVIEW-001: leave out files that a tool writes', () => {
  it.each(['package-lock.json', 'apps/web/yarn.lock', 'poetry.lock', 'go.sum', 'public/app.min.js', 'dist/app.js.map', 'src/api.generated.ts', 'shop_pb2.py', 'src/__generated__/types.ts'])(
    'knows %s',
    (path) => expect(isGenerated(path)).toBe(true),
  );
  it.each(['package.json', 'src/lock.ts', 'src/generated.ts', 'src/admin.js', 'src/map.ts', 'locks/yarn.lock.md'])(
    'reviews %s',
    (path) => expect(isGenerated(path)).toBe(false),
  );

  it('names the file, and counts the rest of the change as completely reviewed', async () => {
    const { input } = await collect({ 'yarn.lock': 'zod@4', 'a.ts': 'a();' }, ['yarn.lock', 'a.ts']);

    expect(input.bundles.map(({ files }) => files.map(({ path }) => path))).toEqual([['a.ts']]);
    expect(input.sources.has('yarn.lock')).toBe(false);
    const results = input.bundles.map((bundle) => ({ bundle, failure: null, hasVerdicts: false, gaps: [] }));
    expect(measureCoverage(input, results)).toEqual({
      ...{ status: 'completed', filesTotal: 1, filesReviewed: 1 },
      gaps: [{ reason: 'generated-file', path: 'yarn.lock' }],
    });
  });

  it('does not mind if GitHub leaves out the diff of a lock file', () => {
    const files = [{ filename: 'package-lock.json', status: 'modified', changes: 41_563 }];

    expect(describeChange({ baseSha: 'base', headSha: 'a', files })).toMatchObject({
      files: [],
      gaps: [{ reason: 'generated-file', path: 'package-lock.json' }],
    });
  });

  it('shows changed generated code as context, and says that it changed', async () => {
    const files = { 'a.ts': "import { b } from './b.generated.js';", 'b.generated.ts': 'export const b = 1;' };
    const { input } = await collect(files, ['a.ts', 'b.generated.ts']);

    expect(describeBundle(input.bundles[0]!, input).text).toContain('=== Generated file, changed too "b.generated.ts" ===');
  });

  it('FR-FEEDBACK-002: notices a change of a lock file', async () => {
    const hash = async (lock: string) => {
      const { input } = await collect({ 'yarn.lock': lock, 'a.ts': 'a();' }, ['yarn.lock', 'a.ts']);
      return hashContext(input.bundles[0]!, input);
    };
    expect(await hash('zod@4')).toBe(await hash('zod@4'));
    expect(await hash('zod@4')).not.toBe(await hash('zod@5'));

    const { input } = await collect({ 'a.ts': 'a();' }, ['a.ts']);
    expect(hashContext(input.bundles[0]!, { ...input, skipped: [{ path: 'yarn.lock' }] })).toBeNull();
  });
});

describe('FR-REVIEW-001: compare package.json with the lock file', () => {
  it('names each difference at its line', () => {
    const lock = lockOf({ '': { dependencies: { 'left-pad': '^1.0.0' }, devDependencies: { vitest: '^5.0.0' } }, 'node_modules/left-pad': {} });

    expect(compareWithLock(manifest, lock, '')).toEqual([
      { line: 3, message: expect.stringContaining('needs left-pad ^2.0.0, but package-lock.json was made for ^1.0.0.') },
      { line: 4, message: expect.stringContaining('needs zod ^4.0.0, but package-lock.json does not have it, so "npm ci" fails.') },
      { line: 1, message: expect.stringContaining('still lists vitest, but package.json does not.') },
    ]);
  });

  it.each([
    ['equal lists', lockOf({ '': { dependencies: { zod: '^4.0.0', 'left-pad': '^2.0.0' } } })],
    ['a lock file without the package', lockOf({ 'apps/web': {} })],
    ['an old lock file', '{"lockfileVersion":1,"dependencies":{}}'],
    ['a broken lock file', '{'],
  ])('says nothing about %s', (_, lock) => expect(compareWithLock(manifest, lock, '')).toEqual([]));

  it('finds the lock file of a workspace', () => {
    const exists = (path: string) => path === 'package-lock.json';

    expect(locateLockFile('apps/web/package.json', exists)).toEqual({ lock: 'package-lock.json', key: 'apps/web' });
    expect(locateLockFile('package.json', exists)).toEqual({ lock: 'package-lock.json', key: '' });
    expect(locateLockFile('package.json', () => false)).toBeUndefined();
  });

  it('tells the model, but does not show the lock file', async () => {
    const files = { 'package.json': manifest, 'package-lock.json': lockOf({ '': { dependencies: { zod: '^4.0.0' } } }) };
    const { input } = await collect(files, ['package.json']);

    const { text } = describeBundle(input.bundles[0]!, input);
    expect(text).toContain('=== Notes from tools ===\n{"path":"package.json","line":3,"message":"package.json needs left-pad');
    expect(text).not.toContain('lockfileVersion');
  });

  it('NFR-SEC-007: hides a credential in the address of a package', async () => {
    const secret = `ghp_${'a1B2'.repeat(9)}`;
    const files = { 'package.json': '{"dependencies":{"x":"1"}}', 'package-lock.json': lockOf({ 'node_modules/x': {}, '': { dependencies: { x: `git+https://${secret}@github.com/a/b` } } }) };
    const { input } = await collect(files, ['package.json']);

    expect(input.notes).toHaveLength(1);
    expect(JSON.stringify(input.notes)).not.toContain(secret);
  });

  it('does not read a very large lock file', async () => {
    const sizes = new Map([['package.json', 10], ['package-lock.json', 6_000_000]]);
    const { input, read } = await collect({ 'package.json': manifest, 'package-lock.json': '{}' }, ['package.json'], { sizes });

    expect(input.notes).toEqual([]);
    expect(read).not.toHaveBeenCalledWith('package-lock.json');
  });
});
