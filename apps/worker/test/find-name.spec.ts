import { GitHubUnavailableError } from '@slopslap/backend';
import { describe, expect, it, vi } from 'vitest';
import { describeChange } from '../src/context/change.js';
import { NameSearch } from '../src/context/find-name.js';
import { collectInput } from '../src/context/review-input.js';
import { compareFixture, openFixture } from './fixtures/changes.js';

const signal = new AbortController().signal;

/** Search from src/pay.ts, whose content is known. */
function open(files: Record<string, string>, known = '') {
  const read = vi.fn(async (path: string) => files[path]!);
  const search = new NameSearch(['src/pay.ts', ...Object.keys(files)], new Set(['src/pay.ts']), read);
  const find = async (name: string) =>
    (await search.find(name, ['src/pay.ts'], new Map([['src/pay.ts', known]]), signal)).map(({ path, startLine }) => `${path}:${startLine}`);
  return { search, read, find };
}
const fill = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`src/n${String(i).padStart(3, '0')}.ts`, '']));

describe('FR-VERIFY-002: find where a name is defined and used', () => {
  it('shows the definition first, and no import or comment', async () => {
    const { find } = open({
      'src/a.ts': "import { cancel } from './z.js';\n// cancel it\ncancel(1);\n",
      'src/z.ts': 'const x = 1;\nexport function cancel(id) {\n  return null;\n}\n',
    });

    expect(await find('cancel')).toEqual(['src/z.ts:2', 'src/a.ts:3']);
  });

  it.each([
    ['Java', 'Order.java', 'class Order {\n  public static Order find(long id) throws E {\n  }\n}\n', 'Order.find()'],
    ['Go', 'order.go', 'package shop\nfunc (o *Order) Find(id int) error {\n}\n', 'Order.Find'],
    ['Ruby', 'order.rb', 'class Order\n  def self.find(id)\n  end\nend\n', 'Order#find'],
    ['Python', 'order.py', 'class Order:\n    def find(self, id):\n        return None\n', 'Order.find'],
  ])('finds a method in %s', async (_, name, source, asked) => {
    expect(await open({ [`far/${name}`]: source }).find(asked)).toEqual([`far/${name}:2`]);
  });

  it('reads the file with a fitting name first, although others are closer', async () => {
    const { find, read } = open({ ...fill(100), 'lib/deep/optimized_image.rb': 'class OptimizedImage\n  def self.shrink\n  end\nend\n' });

    expect(await find('OptimizedImage.shrink')).toEqual(['lib/deep/optimized_image.rb:2']);
    expect(read.mock.calls[0]).toEqual(['lib/deep/optimized_image.rb']);
  });

  it.each([
    ["import { isOwner } from '@shop/lib/queries';\n", 'packages/lib/queries/teams.ts', 'export const isOwner = () => true;\n'],
    ['from shop.rules import is_free, isOwner\n', 'back/shop/rules.py', 'def isOwner():\n    return True\n'],
  ])('follows the import of the name in the shown code', async (known, path, source) => {
    const { find, read } = open({ ...fill(100), [path]: source }, known);

    expect(await find('isOwner')).toEqual([`${path}:1`]);
    expect(read.mock.calls[0]).toEqual([path]);
  });

  it('reads at most 20 files for a name and 60 for a review, each once', async () => {
    const { find, read } = open(fill(200));
    await find('first');
    expect(read).toHaveBeenCalledTimes(20);
    // Both searches run at the same time.
    await Promise.all(['second', 'third', 'fourth'].map(find));
    expect(new Set(read.mock.calls.map(([path]) => path)).size).toBe(60);
    expect(read).toHaveBeenCalledTimes(60);
  });

  it('shows at most three places in each of three files', async () => {
    const users = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`src/${name}.ts`, 'cancel(1);\n'.repeat(5)]));
    const places = await open(users).find('cancel');

    expect(places).toHaveLength(9);
    expect(places.some((place) => place.startsWith('src/d.ts'))).toBe(false);
  });

  it('continues if GitHub does not give a file, but not after another error', async () => {
    const files = { 'src/a.ts': 'cancel(1);\n', 'src/b.ts': '' };
    const missing = open(files);
    missing.read.mockImplementation(async (path) => {
      if (path === 'src/b.ts') throw new GitHubUnavailableError('HTTP 503');
      return files['src/a.ts'];
    });
    expect(await missing.find('cancel')).toEqual(['src/a.ts:1']);

    const broken = open(files);
    broken.read.mockRejectedValue(new Error('Broken'));
    await expect(broken.find('cancel')).rejects.toThrow('Broken');
  });

  it('stops if the review is cancelled', async () => {
    const { search, read } = open(fill(5));
    await expect(search.find('cancel', ['src/pay.ts'], new Map(), AbortSignal.abort())).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });

  it('NFR-SEC-007: searches no sensitive or generated file, and hides credentials', async () => {
    const files = {
      'src/pay.ts': 'pay();\n',
      '.env.ts': 'export const cancel = 1;\n',
      'dist/index.min.js': 'cancel(1);\n',
      'src/keys.ts': "export const cancel = 1;\nconst password = 'SYNTHETIC-MARKER-7';\n",
    };
    const revision = openFixture({ files });
    const read = vi.fn(revision.read);
    const change = describeChange({ baseSha: 'base', headSha: 'head', files: compareFixture({ id: 'x', files, changed: ['src/pay.ts'] }) });
    const input = await collectInput(change, { ...revision, read }, signal);

    expect(await input.findName('cancel', input.bundles[0]!, signal)).toEqual([{ path: 'src/keys.ts', startLine: 1, endLine: 1 }]);
    expect(await input.readAvailable('src/keys.ts')).toContain("password = '[REDACTED]'");
    expect(read).not.toHaveBeenCalledWith('.env.ts');
    expect(read).not.toHaveBeenCalledWith('dist/index.min.js');
  });
});
