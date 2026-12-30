import { describe, expect, it } from 'vitest';
import type { ChangedFile } from '../src/context/change.js';
import { chooseLines, findNames } from '../src/context/excerpt.js';
import type { ReviewInput } from '../src/context/review-input.js';
import { describeBundle } from '../src/pipeline/describe-bundle.js';

/** A function of a few lines that has nothing to do with the change. */
const filler = (name: string) =>
  `export function ${name}(value: number) {\n${`  value += 1; // ${'-'.repeat(60)}\n`.repeat(40)}  return value;\n}\n`;
const PAY = [
  "import { tax } from './tax.js';",
  '',
  "app.use('/pay', pay);",
  '',
  filler('before'),
  '/** Adds the tax. */',
  'export function pay(price: number) {',
  '  const rate = lookUp(price);',
  '  return tax(price, rate);',
  '}',
  '',
  filler('between'),
  'function lookUp(price: number) {',
  '  return price > 100 ? 2 : 1;',
  '}',
  '',
  'export const checkout = (cart: Cart) => {',
  '  return pay(cart.total);',
  '};',
  filler('after'),
].join('\n');
const lineOf = (text: string, source = PAY) => source.split('\n').findIndex((line) => line.includes(text)) + 1;
const patchAt = (number: number, text: string) => `@@ -${number} +${number} @@\n-  old();\n+${text}`;
const changed: ChangedFile = {
  path: 'src/pay.ts',
  status: 'modified',
  patch: patchAt(lineOf('return tax('), '  return tax(price, rate);'),
};
const names = findNames([changed], new Map([['src/pay.ts', PAY]]));
/** The text of the chosen lines. */
const choose = (source: string, options?: Parameters<typeof chooseLines>[2]) => {
  const lines = chooseLines(source, names, options);
  return lines && [...lines].map((number) => source.split('\n')[number - 1]!);
};

describe('FR-REVIEW-001: show the code that matters to a change', () => {
  it('shows the changed function with its comment, what it calls, and what calls it', () => {
    const shown = choose(PAY, { patch: changed.patch })!;

    expect(shown).toEqual(
      expect.arrayContaining([
        '/** Adds the tax. */',
        '  const rate = lookUp(price);',
        '  return price > 100 ? 2 : 1;',
        '  return pay(cart.total);',
      ]),
    );
  });

  it('shows imports, settings, and the first line of everything else', () => {
    const shown = choose(PAY, { patch: changed.patch })!;

    expect(shown).toEqual(
      expect.arrayContaining([
        "import { tax } from './tax.js';",
        "app.use('/pay', pay);",
        'export function before(value: number) {',
        'export function after(value: number) {',
      ]),
    );
    expect(shown.some((line) => line.includes('value += 1'))).toBe(false);
  });

  it('shows the definitions in another file that the change uses, and the code that uses the change', () => {
    const other = `${filler('first')}export function tax(price: number, rate: number) {\n  return price * rate;\n}\n${filler('second')}test('it', () => {\n  expect(pay(1)).toBe(2);\n});\n`;

    expect(choose(other)).toEqual(expect.arrayContaining(['  return price * rate;', '  expect(pay(1)).toBe(2);']));
  });

  it('finds callers of a function that the change removed', () => {
    const removed: ChangedFile = { path: 'a.ts', status: 'removed', patch: '@@ -1,2 +0,0 @@\n-export function gone() {\n-}' };

    expect(findNames([removed], new Map()).defined).toEqual(new Set(['gone']));
  });

  it('follows the indentation of Python, also after a long signature', () => {
    const long = (name: string) => `def ${name}(value):\n${`    value += 1  # ${'-'.repeat(60)}\n`.repeat(40)}    return value\n\n\n`;
    const source = `${long('before')}@cached\ndef pay(\n    price: int,\n) -> int:\n    if price:\n        return 1\n    return 2\n\n\n${long('after')}`;
    const patch = patchAt(lineOf('        return 1', source), '        return 1');
    const shown = choose(source, { patch })!;

    expect(shown.join('\n')).toContain(
      '@cached\ndef pay(\n    price: int,\n) -> int:\n    if price:\n        return 1\n    return 2',
    );
    expect(shown.filter((line) => line.includes('value += 1'))).toEqual([]);
  });

  it('shows only the closest lines of a function that is very long', () => {
    const body = Array.from({ length: 400 }, (_, i) => `  step(${i + 1});`).join('\n');
    const source = `export function long() {\n${body}\n}\n`;
    const lines = chooseLines(source, { used: new Set(), defined: new Set() }, { patch: patchAt(200, '  step(199);') })!;

    expect(lines.has(1)).toBe(true);
    expect(lines.has(200)).toBe(true);
    expect(lines.has(190)).toBe(true);
    expect(lines.size).toBeLessThan(60);
  });

  it('leaves out what was found by name if that would fill the message', () => {
    const users = Array.from({ length: 30 }, (_, i) => filler(`user${i}`).replace('  return value;', '  return pay(value);'));
    const source = PAY + users.join('');
    const used = new Set([...names.used, ...Array.from({ length: 30 }, (_, i) => `user${i}`)]);
    const lines = chooseLines(source, { ...names, used }, { patch: changed.patch })!;

    expect(lines.has(lineOf('return tax(', source))).toBe(true);
    expect(lines.has(lineOf('import { tax }', source))).toBe(true);
    expect(lines.has(lineOf('function user7(', source))).toBe(true);
    expect(lines.has(lineOf('function user7(', source) + 5)).toBe(false);
  });

  it('always shows the lines that a claim cites', () => {
    const number = lineOf('export function after') + 20;

    const cited = chooseLines(PAY, names, { wanted: [{ startLine: number - 3, endLine: number }] })!;

    expect([3, 2, 1, 0].every((before) => cited.has(number - before))).toBe(true);
    expect(chooseLines(PAY, names)!.has(number)).toBe(false);
  });

  it('shows the whole file if it is short, if little could be left out, or if a chosen file has no match', () => {
    const unrelated = filler('first') + filler('second');

    expect(chooseLines('export const a = 1;\n', names)).toBeUndefined();
    expect(chooseLines(`export function pay() {\n${'  step();\n'.repeat(90)}  ${'x'.repeat(4_000)};\n}\n`, names)).toBeUndefined();
    expect(chooseLines(unrelated, names)).toBeDefined();
    expect(chooseLines(unrelated, names, { needsMatch: true })).toBeUndefined();
  });

  it('stays fast for crafted text', () => {
    const nested = Array.from({ length: 16_000 }, (_, i) => `  pay${i}() {`).join('\n');
    const crafted = [
      nested,
      `${' '.repeat(50_000)}x`, `  a${'('.repeat(100_000)}`, `${'  static'.repeat(20_000)}`, '  a<'.repeat(30_000), ' '.repeat(100) + '{\n'.repeat(50_000),
    ];
    const start = performance.now();
    const all = new Set(nested.match(/pay\d+/g));
    for (const source of crafted) chooseLines(source, { used: all, defined: all }, { patch: changed.patch });

    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

describe('FR-REVIEW-001: tell the model what an excerpt leaves out', () => {
  const input = (sources: Record<string, string>): ReviewInput => ({
    ...{ baseSha: 'base', headSha: 'head', skipped: [], notes: [], gaps: [], readAvailable: async () => '', findName: async () => [] },
    bundles: [{ files: [changed], project: [], related: [], callers: [], available: [], nearby: [] }],
    sources: new Map(Object.entries(sources)),
  });

  it('marks left out lines, does not count them as shown, and shows all of a requested file', () => {
    const review = input({ 'src/pay.ts': PAY });
    const excerpt = describeBundle(review.bundles[0]!, review);
    const whole = describeBundle(review.bundles[0]!, review, { requested: ['src/pay.ts'] });
    const hidden = lineOf('export function after') + 20;

    expect(excerpt.text).toContain('=== Excerpt: Changed file "src/pay.ts" ===');
    expect(excerpt.text).toMatch(/export function after.*\n\.\.\./);
    expect(excerpt.shortened).toEqual(['src/pay.ts']);
    expect(excerpt.shown.get('src/pay.ts')!.has(hidden)).toBe(false);
    expect(whole.text.startsWith(excerpt.text)).toBe(true);
    expect(whole.shown.get('src/pay.ts')!.has(hidden)).toBe(true);
  });

  it('shows whole files to a search, and shortens the other files first if not everything fits', () => {
    const describeWith = (length: number, own = PAY) => {
      const related = ['src/a.ts', 'src/b.ts'];
      const long = `export function first() {\n${`  work(); // ${'-'.repeat(60)}\n`.repeat(length)}}\n`;
      const review = input({ 'src/pay.ts': own, 'src/a.ts': long, 'src/b.ts': long });
      const { text, shortened, gaps } = describeBundle({ ...review.bundles[0]!, related }, review, { isWhole: true });
      expect(text.length).toBeLessThanOrEqual(180_000);
      return { shortened, gaps };
    };

    expect(describeWith(100)).toEqual({ shortened: [], gaps: [] });
    expect(describeWith(1_200)).toEqual({ shortened: ['src/a.ts', 'src/b.ts'], gaps: [] });
    const huge = PAY + Array.from({ length: 60 }, (_, i) => filler(`more${i}`)).join('');
    expect(describeWith(1_200, huge)).toEqual({ shortened: ['src/pay.ts', 'src/a.ts', 'src/b.ts'], gaps: [] });
  });
});
