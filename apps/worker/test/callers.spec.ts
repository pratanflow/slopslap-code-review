import { GitHubUnavailableError } from '@slopslap/backend';
import { describe, expect, it, vi } from 'vitest';
import { describeChange } from '../src/context/change.js';
import { collectInput } from '../src/context/review-input.js';
import { describeBundle } from '../src/pipeline/describe-bundle.js';
import { compareFixture, openFixture } from './fixtures/changes.js';

const PATCH = '@@ -1 +1 @@\n-export const pay = (sum) => sum;\n+export const pay = (sum) => sum / 2;';
const paid = { filename: 'src/pay.ts', status: 'modified', changes: 2, patch: PATCH };
const code = {
  'src/pay.ts': 'export const pay = (sum) => sum / 2;\n',
  'src/shop.ts': "import { pay } from './pay.js';\npay(10);\n",
  'src/types.ts': "import type { Sum } from './pay.js';\n",
  'src/other.ts': "import { pay } from './bank.js';\npay(10);\n",
  'src/bank.ts': 'export const pay = 1;\n',
};

/** Collect the input of a change to src/pay.ts. */
async function collect(files: Record<string, string>, changed = [paid], read = openFixture({ files }).read) {
  const spy = vi.fn(read);
  const change = describeChange({ baseSha: 'base', headSha: 'a', files: changed });
  const input = await collectInput(change, { ...openFixture({ files }), read: spy }, new AbortController().signal);
  return { input, bundle: input.bundles[0]!, read: spy };
}

describe('FR-REVIEW-001: find who uses the changed code', () => {
  it('finds the files that import the change and use its names, and nothing else', async () => {
    const { input, bundle } = await collect(code);

    expect(bundle.callers).toEqual(['src/shop.ts']);
    // The model does not need to ask for it, and may still ask for the others.
    expect(bundle.nearby.sort()).toEqual(['src/bank.ts', 'src/other.ts', 'src/types.ts']);
    expect([...input.sources.keys()].sort()).toEqual(['src/pay.ts', 'src/shop.ts']);
    expect(describeBundle(bundle, input).text).toContain('=== Caller "src/shop.ts" ===\n 1 | import { pay }');
  });

  it('finds a caller of a removed function', async () => {
    const removed = { ...paid, patch: '@@ -1,2 +1 @@\n-export const refund = () => 1;\n export const pay = (sum) => sum;' };
    const { bundle } = await collect({ ...code, 'src/back.ts': "import { refund } from './pay.js';\nrefund();\n" }, [removed]);

    expect(bundle.callers).toContain('src/back.ts');
  });

  it('finds a caller in Python', async () => {
    const files = { 'shop/pay.py': 'def pay(total):\n    return total\n', 'tests/test_pay.py': 'from shop.pay import pay\n\nassert pay(1) == 1\n' };
    const patch = '@@ -1,2 +1,2 @@\n def pay(total):\n-    return 0\n+    return total';
    const { bundle } = await collect(files, [{ filename: 'shop/pay.py', status: 'modified', changes: 2, patch }]);

    expect(bundle.callers).toEqual(['tests/test_pay.py']);
  });

  it('keeps the four that use the most of the change', async () => {
    const patch = `${PATCH}\n+export const refund = 1;`;
    const users = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`src/u${i}.ts`, "import { pay } from './pay.js';\npay(1);\n"]));
    const files = { ...code, ...users, 'src/pay.ts': `${code['src/pay.ts']}export const refund = 1;\n`, 'src/z.ts': "import { pay, refund } from './pay.js';\n" };
    const { bundle } = await collect(files, [{ ...paid, patch }]);

    expect(bundle.callers).toHaveLength(4);
    expect(bundle.callers[0]).toBe('src/z.ts');
  });

  it('reads no other file for a new file or a document', async () => {
    const added = compareFixture({ id: 'inline', files: code, changed: ['src/pay.ts'] });
    expect((await collect(code, added as (typeof paid)[])).read).toHaveBeenCalledTimes(1);

    const document = { ...paid, filename: 'README.md' };
    expect((await collect({ ...code, 'README.md': 'pay' }, [document])).read).toHaveBeenCalledTimes(1);
  });

  it('reads at most 40 files for a bundle', async () => {
    const others = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`src/n${i}.ts`, '']));
    const { read } = await collect({ 'src/pay.ts': code['src/pay.ts'], ...others });

    expect(read).toHaveBeenCalledTimes(41);
  });

  it('continues if GitHub does not give a file', async () => {
    const read = async (path: string) => {
      if (path === 'src/shop.ts') throw new GitHubUnavailableError('HTTP 503');
      return openFixture({ files: code }).read(path);
    };
    const { bundle } = await collect(code, [paid], read);

    expect(bundle.callers).toEqual([]);
  });

  it('NFR-SEC-007: hides credentials in a caller', async () => {
    const secret = `ghp_${'a1B2'.repeat(9)}`;
    const { input } = await collect({ ...code, 'src/shop.ts': `${code['src/shop.ts']}const t = '${secret}';\n` });

    expect(input.sources.get('src/shop.ts')).toContain('[REDACTED]');
    expect(input.gaps).toContainEqual({ reason: 'secret-hidden', path: 'src/shop.ts' });
  });
});
