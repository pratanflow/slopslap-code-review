import { describe, expect, it } from 'vitest';
import { lintChange } from '../src/context/lint.js';
import type { Bundle } from '../src/context/review-input.js';

const { signal } = new AbortController();

/** Lint files whose lines are all new, except those that start with a space in the diff. */
function lint(files: Record<string, string>, { unchanged = [] as number[], timeoutMs = undefined as number | undefined, stop = signal } = {}) {
  const changed = Object.entries(files).map(([path, text]) => {
    const lines = text.split('\n').map((line, i) => (unchanged.includes(i + 1) ? ' ' : '+') + line);
    return { path, status: 'modified', patch: ['@@ -1,1 +1,9 @@', ...lines].join('\n') };
  });
  const bundles = [{ files: changed }] as unknown as Bundle[];
  return lintChange({ bundles, sources: new Map(Object.entries(files)) }, stop, timeoutMs);
}

describe('notes of linters', () => {
  it('finds mistakes in Python and in TypeScript', async () => {
    const notes = await lint({
      'pay.py': 'def pay(items=[]):\n    return total(items)\n',
      'src/ก.ts': "const ราคา = 'บาท';\nexport const isFree = (n: number) => n === NaN;\nexport { ราคา };\n",
      'src/view.tsx': 'export const o = { a: 1, a: 2 };\n',
    });
    expect(notes.map(({ path, line, message }) => [path, line, /\((\w+)\)$/.exec(message)?.[1]])).toEqual([
      ['pay.py', 1, 'B006'],
      ['pay.py', 2, 'F821'],
      ['src/ก.ts', 2, 'useIsNan'],
      ['src/view.tsx', 1, 'noDuplicateObjectKeys'],
    ]);
  });

  it('says nothing about style, unused names, or lines that did not change', async () => {
    expect(await lint({ 'a.py': 'import os\nx = f"text"\n', 'a.ts': "import { b, a } from './a';\nlet x: any = 1;\n" })).toEqual([]);
    const old = { 'a.ts': 'export const o = (n: number) => n === NaN;\nexport const p = 1;\n' };
    expect(await lint(old, { unchanged: [1] })).toEqual([]);
  });

  it('still reads the other files if one cannot be parsed, and limits the notes for one file', async () => {
    const notes = await lint({ 'broken.ts': 'const = = {', 'broken.py': 'def (:', 'a.ts': 'export const o = [1, NaN].map((n) => n === NaN);\n', 'b.py': 'x = missing\n'.repeat(9) });
    expect(notes.filter(({ path }) => path.startsWith('broken'))).toEqual([]);
    expect(notes.filter(({ path }) => path === 'a.ts')).toHaveLength(1);
    expect(notes.filter(({ path }) => path === 'b.py')).toHaveLength(5);
  });

  it('NFR-SEC-007: follows no settings of the reviewed project, but a comment can turn a rule off', async () => {
    const settings = { 'biome.json': '{"linter":{"enabled":false}}', 'ruff.toml': 'ignore = ["F821"]' };
    expect(await lint({ ...settings, 'a.py': 'x = missing\n', 'a.ts': 'export const o = (n: number) => n === NaN;\n' })).toHaveLength(2);
    expect(await lint({ 'a.py': 'x = missing  # noqa\n' })).toEqual([]);
  });

  it('does without notes if the linters take too long, but stops with the review', async () => {
    const files = { 'a.py': 'x = missing\n' };
    expect(await lint(files, { timeoutMs: 1 })).toEqual([]);
    await expect(lint(files, { stop: AbortSignal.abort(new Error('Stopped')) })).rejects.toThrow('Stopped');
    expect(await lint({ 'a.go': 'package a', 'README.md': '# A' })).toEqual([]);
  });
});
