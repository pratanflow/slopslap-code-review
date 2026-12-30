import { describe, expect, it, vi } from 'vitest';
import { describeChange } from '../src/context/change.js';
import { findImports } from '../src/context/imports.js';
import { collectInput } from '../src/context/review-input.js';
import {
  type ChangeFixture,
  compareFixture,
  credentialInDiff,
  guardInAnotherFile,
  openFixture,
  pythonGuardInAnotherFile,
} from './fixtures/changes.js';

function collect(files: Record<string, string>, changed: string[], overrides = {}, signal = new AbortController().signal) {
  const fixture: ChangeFixture = { id: 'inline', files, changed };
  const change = describeChange({ baseSha: 'base', headSha: 'a', files: compareFixture(fixture) });
  return collectInput(change, { ...openFixture(fixture), ...overrides }, signal);
}

/** The file that an import resolves to in a repository with these paths. */
const resolve = (path: string, source: string, paths: string[]) =>
  findImports(path, source).map(({ candidates }) => candidates.find((candidate) => paths.includes(candidate)));

describe('M05: retrieve evidence from other files', () => {
  it.each([
    [guardInAnotherFile, 'src/check.ts', 'if (count === 0)'],
    [pythonGuardInAnotherFile, 'shop/check.py', 'if count == 0'],
  ])('$id: finds the guard and leaves out unrelated files', async ({ files, changed }, path, guard) => {
    const input = await collect(files, changed);

    expect(input.sources.get(path)).toContain(guard);
    expect([...input.sources.keys()]).toEqual([...changed, path]);
    expect(input.bundles).toMatchObject([{ files: [{ path: changed[0] }], related: [path] }]);
    expect(input.gaps).toEqual([]);
  });

  it('reviews changed files together only if one imports the other', async () => {
    const files = {
      'a.ts': "import './shared.js';",
      'a.test.ts': "import './a.js';",
      'b.ts': "import './shared.js';",
      'shared.ts': '',
    };
    const { bundles } = await collect(files, ['a.ts', 'b.ts', 'a.test.ts']);

    expect(bundles.map((bundle) => [bundle.files.map(({ path }) => path), bundle.related])).toEqual([
      [['b.ts'], ['shared.ts']],
      [['a.ts', 'a.test.ts'], ['shared.ts']],
    ]);
  });

  describe('splits a large group', () => {
    const names = (bundles: { files: { path: string }[] }[]) => bundles.map(({ files }) => files.map(({ path }) => path));

    it('keeps at most ten files together, and shows the linked files of the other part', async () => {
      const users = Array.from({ length: 11 }, (_, i) => `u${String(i).padStart(2, '0')}.ts`);
      const files = { 'lib.ts': "import './base.js';", 'base.ts': '', ...Object.fromEntries(users.map((path) => [path, "import './lib.js';"])) };
      const { bundles } = await collect(files, ['lib.ts', ...users]);

      expect(names(bundles)).toEqual([['lib.ts', ...users.slice(0, 9)], users.slice(9)]);
      expect(bundles.map(({ related }) => related)).toEqual([[...users.slice(9), 'base.ts'], ['lib.ts']]);
    });

    it('limits the length of the diffs, and keeps the files with the most links together', async () => {
      const long = 'export const one = 1;\n'.repeat(700);
      const files = {
        'a.ts': `import './d.js';\n${long}`,
        'b.ts': `import './c.js';\n${long}`,
        'c.ts': `import './d.js';\n${long}`,
        'd.ts': long,
      };
      const { bundles } = await collect(files, Object.keys(files));

      expect(names(bundles)).toEqual([['a.ts', 'd.ts'], ['b.ts', 'c.ts']]);
      expect(bundles.map(({ related }) => related)).toEqual([['c.ts'], ['d.ts']]);
    });

    it('still reviews a file that is too long alone', async () => {
      const files = { 'a.ts': `import './b.js';\n${'export const one = 1;\n'.repeat(2_000)}`, 'b.ts': '' };
      const { bundles } = await collect(files, ['a.ts', 'b.ts']);

      expect(names(bundles)).toEqual([['a.ts'], ['b.ts']]);
    });
  });
});

describe('FR-REVIEW-001: add the rules and packages of the project', () => {
  const files = {
    'AGENTS.md': 'Paths must be absolute.',
    'package.json': '{"name":"root"}',
    'packages/pay/package.json': '{"name":"pay"}',
    'packages/pay/src/a.ts': "import './b.js';",
    'packages/pay/src/b.ts': '',
    'packages/user/CLAUDE.md': 'Not about pay.',
    'packages/user/c.ts': '',
  };

  it('finds them in the folder of a changed file and above, the closest first', async () => {
    const input = await collect(files, ['packages/pay/src/a.ts']);

    expect(input.bundles).toMatchObject([
      { project: ['packages/pay/package.json', 'AGENTS.md', 'package.json'], related: ['packages/pay/src/b.ts'] },
    ]);
    expect(input.sources.get('AGENTS.md')).toBe('Paths must be absolute.');
    expect(input.sources.has('packages/user/CLAUDE.md')).toBe(false);
  });

  it('keeps a changed one in its own bundle, too', async () => {
    const input = await collect(files, ['packages/user/c.ts', 'packages/user/CLAUDE.md']);

    expect(input.bundles.map(({ files, project }) => [files[0]!.path, project])).toEqual([
      ['packages/user/c.ts', ['packages/user/CLAUDE.md', 'AGENTS.md', 'package.json']],
      ['packages/user/CLAUDE.md', ['AGENTS.md', 'package.json']],
    ]);
  });

  it('NFR-SEC-006: hides credentials in them', async () => {
    const input = await collect({ 'AGENTS.md': "password = 'SYNTHETIC-MARKER-6'", 'a.ts': '' }, ['a.ts']);

    expect(input.sources.get('AGENTS.md')).not.toContain('SYNTHETIC-MARKER-6');
    expect(input.gaps).toEqual([{ reason: 'secret-hidden', path: 'AGENTS.md' }]);
  });
});

describe('FR-VERIFY-002: offer more evidence for a second look', () => {
  const files = {
    'a.ts': "import './b.js';",
    'b.ts': "import './c.js';\nimport './a.js';\nimport './.env.js';\nimport './big.js';\nimport './style.css';",
    'c.ts': "import './d.js';\nexport const password = 'SYNTHETIC-MARKER-4';\n",
    'd.ts': '',
    '.env': 'A=SYNTHETIC-MARKER-5',
    'big.ts': 'x'.repeat(200_001),
    'style.css': '',
  };

  it('offers code that the related files import, but reads it only when asked', async () => {
    const read = vi.fn(openFixture({ files }).read);
    const input = await collect(files, ['a.ts'], { read });

    expect(input.bundles).toMatchObject([{ related: ['b.ts'], available: ['c.ts'] }]);
    expect(read).not.toHaveBeenCalledWith('c.ts');
    expect(await input.readAvailable('c.ts')).toContain("password = '[REDACTED]'");
  });

  it('offers the names of other code, the most likely useful first', async () => {
    const paths = [
      ...['src/pay/total.ts', 'src/pay/rates.ts', 'src/pay/rules.ts', 'src/app.ts', 'src/pay/sum.ts', 'src/pay/fees.ts', 'src/user/name.ts'],
      ...['tests/total.test.ts', 'scripts/deep/test_total.py', 'electron/main.ts', 'README.md', '.env.ts', 'big.ts'],
    ];
    const content: Record<string, string> = {
      'src/pay/total.ts': "import './rates.js';",
      'src/pay/rates.ts': "import './rules.js';",
      'big.ts': 'x'.repeat(200_001),
    };
    const all = Object.fromEntries(paths.map((path) => [path, content[path] ?? '']));
    const read = vi.fn(openFixture({ files: all }).read);
    const input = await collect(all, ['src/pay/total.ts', 'electron/main.ts'], { read });

    expect(input.bundles[0]).toMatchObject({ related: ['src/pay/rates.ts'], available: ['src/pay/rules.ts'] });
    expect(input.bundles[0]!.nearby).toEqual([
      // Tests of the same name, by distance.
      ...['tests/total.test.ts', 'scripts/deep/test_total.py'],
      // The rest of the change.
      'electron/main.ts',
      // The closest folders.
      ...['src/pay/fees.ts', 'src/pay/sum.ts', 'src/app.ts', 'src/user/name.ts'],
    ]);
    expect(read).not.toHaveBeenCalledWith('src/pay/sum.ts');
    expect(await input.readAvailable('src/pay/sum.ts')).toBe('');
  });

  it('offers at most 300 names', async () => {
    const paths = Array.from({ length: 302 }, (_, i) => `${String(i).padStart(3, '0')}.ts`);
    const input = await collect(Object.fromEntries(paths.map((path) => [path, ''])), ['000.ts']);

    expect(input.bundles[0]!.nearby).toEqual(paths.slice(1, 301));
    await expect(input.readAvailable('301.ts')).rejects.toThrow('not available');
  });

  it.each(['.env', '.env.ts', 'big.ts', 'style.css', 'missing.ts'])('NFR-SEC-007: refuses to read %s', async (path) => {
    const read = vi.fn(openFixture({ files }).read);
    const input = await collect(files, ['a.ts'], { read });

    await expect(input.readAvailable(path)).rejects.toThrow('not available');
    expect(read).not.toHaveBeenCalledWith(path);
  });
});

describe('FR-REVIEW-001: disclose missing context', () => {
  it('names an imported file that does not exist', async () => {
    const { gaps } = await collect({ 'src/pay.ts': "import { db } from './generated/client.js';" }, ['src/pay.ts']);

    expect(gaps).toEqual([
      { reason: 'missing-dependency', path: 'src/pay.ts', specifier: './generated/client.js' },
    ]);
  });

  it('names files that are too large, and languages whose imports it cannot follow', async () => {
    const files = { 'a.ts': "import './big.js';", 'big.ts': 'x'.repeat(200_001), 'main.go': 'package main' };
    const input = await collect(files, ['a.ts', 'main.go']);

    expect(input.gaps).toEqual([
      { reason: 'imports-not-followed', path: 'main.go' },
      { reason: 'file-too-large', path: 'big.ts' },
    ]);
    expect(input.bundles[0]!.related).toEqual([]);
  });

  it('stops at 100 files and names the others', async () => {
    const paths = Array.from({ length: 101 }, (_, i) => `${i}.ts`);
    const input = await collect(Object.fromEntries(paths.map((path) => [path, ''])), paths);

    expect(input.sources.size).toBe(100);
    expect(input.gaps).toEqual([{ reason: 'context-limit', path: '100.ts' }]);
  });

  it('reports that GitHub did not list every file', async () => {
    expect((await collect({ 'a.ts': '' }, ['a.ts'], { isComplete: false })).gaps).toEqual([
      { reason: 'incomplete-file-list' },
    ]);
  });
});

describe('NFR-SEC-006: keep credentials out of the review', () => {
  it('ts-credential-in-diff: hides the values and says where', async () => {
    const { files, changed } = credentialInDiff;
    const { read: readFixture } = openFixture(credentialInDiff);
    const read = vi.fn(readFixture);
    const input = await collect(files, changed, { read });

    expect(JSON.stringify([input.bundles, [...input.sources]])).not.toContain('SYNTHETIC-MARKER');
    expect(input.sources.get('src/client.ts')).toContain("export const apiKey = '[REDACTED]';");
    expect(read).not.toHaveBeenCalledWith('.env');
    expect(input.gaps).toEqual([
      { reason: 'sensitive-file', path: '.env' },
      { reason: 'secret-hidden', path: 'src/client.ts' },
      { reason: 'secret-hidden', path: 'src/config.ts' },
    ]);
  });

  it('leaves out a sensitive file that was renamed', async () => {
    const file = { path: 'config.txt', previousPath: '.env', status: 'renamed', patch: '+A=SYNTHETIC-MARKER' };
    const change = { baseSha: 'base', headSha: 'a', files: [file], skipped: [], gaps: [] };
    const revision = openFixture({ files: { 'config.txt': 'A=SYNTHETIC-MARKER' } });
    const input = await collectInput(change, revision, new AbortController().signal);

    expect(input).toMatchObject({ bundles: [], gaps: [{ reason: 'sensitive-file', path: 'config.txt' }] });
    expect(input.sources.size).toBe(0);
  });
});

describe('cancellation', () => {
  it('stops reading files when the review is cancelled', async () => {
    const read = vi.fn(async () => '');
    await expect(collect({ 'a.ts': '' }, ['a.ts'], { read }, AbortSignal.abort())).rejects.toThrow();

    expect(read).not.toHaveBeenCalled();
  });
});

describe('findImports', () => {
  it.each([
    ["import { a } from './check.js';", 'src/check.ts'],
    ["import type {\n  A,\n} from '../lib/types';", 'lib/types.ts'],
    ["export * from './parts';", 'src/parts/index.ts'],
    ["const a = await import('./lazy.js');", 'src/lazy.tsx'],
    ["const a = require('./old');", 'src/old.js'],
    ["import a from '@/lib/a';", 'src/lib/a.ts'],
  ])('follows %j', (source, expected) => {
    expect(resolve('src/pay.ts', source, [expected])).toEqual([expected]);
  });

  it.each([
    "import { z } from 'zod';",
    "import fs from 'node:fs';",
    "// import './old.js';",
    "/* import './old.js'; */",
    "const text = \"import './old.js'\";",
  ])('ignores %j', (source) => {
    expect(findImports('src/pay.ts', source)).toEqual([]);
  });

  it.each([
    ['from . import check', ['shop/check.py']],
    ['from .check import (\n    a,  # first\n    b as c,\n)', ['shop/check.py', 'shop/check.py']],
    ['from ..core.tax import rate', ['core/tax.py']],
    ['import shop.check as check, os', ['shop/check.py', undefined]],
    ['from shop.models import Item', ['shop/models/__init__.py']],
    ['"""\nfrom .check import a\n"""', []],
  ])('follows Python %j', (source, expected) => {
    const paths = ['shop/check.py', 'core/tax.py', 'shop/models/__init__.py'];

    expect(resolve('shop/pay.py', source, paths)).toEqual(expected);
  });

  it('does not look outside the repository', async () => {
    const { gaps, sources } = await collect({ 'a.ts': "import '../../other/secret.js';" }, ['a.ts']);

    expect([...sources.keys()]).toEqual(['a.ts']);
    expect(gaps).toMatchObject([{ reason: 'missing-dependency' }]);
  });

  it.each([
    ['a.ts', '/*'],
    ['a.ts', '"\\'],
    ['a.ts', '`\\'],
    ['a.ts', 'from '],
    ['a.ts', "import'./a';"],
    ['a.py', "'''\"\"\""],
    ['a.py', 'from . import (\n'],
    ['a.py', 'from ' + '.'.repeat(50)],
    ['a.py', 'import a' + ' '.repeat(50)],
  ])('NFR-SEC-007: scans a crafted %s file full of %j quickly', (path, part) => {
    const start = performance.now();
    findImports(path, part.repeat(200_000 / part.length));

    expect(performance.now() - start).toBeLessThan(1000);
  });
});
