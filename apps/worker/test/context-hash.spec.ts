import type { ComparedFile } from '@slopslap/backend';
import { describe, expect, it } from 'vitest';
import { describeChange } from '../src/context/change.js';
import { hashContext } from '../src/context/context-hash.js';
import { collectInput } from '../src/context/review-input.js';
import { compareFixture, openFixture } from './fixtures/changes.js';

/** pay.ts has the finding. page.ts calls it, check.ts guards it, and tool.ts has nothing to do with it. */
const files: Record<string, string> = {
  'src/pay.ts': "import { check } from './check.js';\nexport const average = (a, b) => (check(b), a / b);\n",
  'src/check.ts': "import { rule } from './rule.js';\nexport const check = rule;\n",
  'src/rule.ts': 'export const rule = (b) => { if (!b) throw 0; };\n',
  'src/page.ts': "import { average } from './pay.js';\nexport const page = (b) => b && average(1, b);\n",
  'src/wrapper.ts': "import { page } from './page.js';\nexport const wrapper = (b) => page(b);\n",
  'src/tool.ts': 'export const tool = 1;\n',
};
const first = ['src/pay.ts', 'src/tool.ts'];

interface Revision {
  edits?: Record<string, string>;
  changed?: string[];
  baseSha?: string;
  extra?: ComparedFile[];
}

/** Hash the context of src/pay.ts at a revision of the pull request. */
async function hash({ edits = {}, changed = first, baseSha = 'base', extra = [] }: Revision = {}) {
  const fixture = { id: 'inline', files: { ...files, ...edits }, changed };
  const change = describeChange({ baseSha, headSha: 'any', files: [...compareFixture(fixture), ...extra] });
  const input = await collectInput(change, openFixture(fixture), new AbortController().signal);
  return hashContext(input.bundles.find((bundle) => bundle.files.some(({ path }) => path === 'src/pay.ts'))!, input);
}
const edit = (path: string, changed = [...first, path]) => ({
  edits: { [path]: `${files[path] ?? ''}// Edited.\n` },
  changed: [...new Set(changed)],
});

describe('FR-FEEDBACK-002: notice what a finding depends on', () => {
  it('stays the same after an unrelated edit, whatever the order of the files', async () => {
    const before = await hash();
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(await hash(edit('src/tool.ts'))).toBe(before);
    const linked = ['src/pay.ts', 'src/page.ts', 'src/check.ts'];
    expect(await hash({ changed: [...linked].reverse() })).toBe(await hash({ changed: linked }));
  });

  it.each([
    ['the code itself', edit('src/pay.ts')],
    ['a guard', edit('src/check.ts')],
    ['a guard behind another file', edit('src/rule.ts')],
    ['a caller', edit('src/page.ts')],
    ['a caller of a caller', edit('src/wrapper.ts')],
    ['a document, which can state a requirement', edit('docs/rules.md')],
    ['the packages of the project', edit('setup.py')],
    ['code whose imports are not followed', edit('main.go')],
    ['the revision that the pull request started from', { baseSha: 'other' }],
  ])('changes with %s', async (_, revision) => {
    expect(await hash(revision)).not.toBe(await hash());
  });

  it('gives no answer if a change could go unnoticed', async () => {
    const large = { filename: 'src/large.ts', status: 'modified', changes: 9000 };
    expect(await hash({ extra: [large] })).toBeNull();
  });
});
