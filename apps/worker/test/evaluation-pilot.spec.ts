import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectInput } from '../src/context/review-input.js';
import { describeChange } from '../src/context/change.js';
import { main } from '../src/evaluation/cli.js';
import {
  type Draft,
  type EvaluationCase,
  type Labels,
  openWorkspace,
  readDataset,
  readDrafts,
} from '../src/evaluation/dataset.js';
import type { LabelCheck } from '../src/evaluation/label.js';
import { readSources, type Source } from '../src/evaluation/sources.js';

const PILOT = 'evaluation/pilot';
const { signal } = new AbortController();

let directory: string;
let dataset: string;
let upstream: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'pilot-'));
  dataset = join(directory, 'dataset');
  mkdirSync(dataset);
  // Git takes this folder for GitHub, so no test needs the network.
  upstream = join(directory, 'github');
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', `url.${upstream}/.insteadOf`);
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/');
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true });
});

async function evaluate(command: string, answers?: (string | null)[]) {
  const lines: string[] = [];
  const questions: string[] = [];
  const prompt = async (question: string) => {
    questions.push(question);
    return answers?.shift() ?? null;
  };
  const surroundings = { print: (text: string) => lines.push(text), ...(answers && { prompt }) };
  const status = await main([command, dataset, '--clones', join(directory, 'clones')], {}, signal, surroundings);
  return { status, text: lines.join('\n'), questions };
}

async function validateDataset(partition: string): Promise<string> {
  const lines: string[] = [];
  await main(['validate', dataset, '--partition', partition], {}, signal, { print: (text) => lines.push(text) });
  return lines.join('\n');
}

const writeLines = (file: string, values: unknown[]) =>
  writeFileSync(join(dataset, file), values.map((value) => `${JSON.stringify(value)}\n`).join(''));
const readAll = <T>(file: string): T[] =>
  readFileSync(join(dataset, file), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);

/** A repository on the stand-in for GitHub. */
class Repository {
  readonly path: string;

  constructor(readonly name: string) {
    this.path = join(upstream, name);
    mkdirSync(this.path, { recursive: true });
    this.git('init', '--quiet', '--initial-branch=main');
  }

  git(...args: string[]): string {
    const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false'];
    return execFileSync('git', ['-C', this.path, '-c', 'core.autocrlf=false', ...identity, ...args])
      .toString()
      .trim();
  }

  commit(files: Record<string, string | null>): string {
    for (const [path, content] of Object.entries(files)) {
      const target = join(this.path, path);
      mkdirSync(dirname(target), { recursive: true });
      if (content === null) rmSync(target);
      else writeFileSync(target, content);
    }
    this.git('add', '--all');
    this.git('commit', '--quiet', '--message', 'Change');
    return this.git('rev-parse', 'HEAD');
  }
}

function describeSource(repository: string, baseSha: string, headSha: string, changes: Partial<Source> = {}): Source {
  return {
    ...{ caseId: repository.split('/')[1]!, repository, pullRequest: 1, remote: `https://github.com/${repository}` },
    ...{ baseSha, headSha, mergeBaseSha: baseSha, cutoff: '2026-01-01T00:00:00Z', reference: 'A later fix' },
    ...{ changedFiles: { typescript: 1 }, referenceCategories: { correctness: 1 }, license: 'MIT' },
    uses: {
      ...{ localEvaluation: 'permitted', hostedEvaluation: 'permitted' },
      ...{ training: 'not-checked', redistribution: 'permitted' },
    },
    ...{ disposition: 'accepted', reason: 'Permitted.' },
    ...changes,
  };
}

const describeCase = ({ caseId, repository, baseSha, headSha }: Source, checksum: string): EvaluationCase => ({
  ...{ caseId, source: 'pull-request', group: repository, partition: 'development', language: 'typescript' },
  ...{ baseSha, headSha, checksum },
  provenance: {
    ...{ origin: 'https://github.com', license: 'MIT', collectedAt: '2026-12-28' },
    permittedUses: ['local-evaluation', 'hosted-evaluation'],
  },
});

/** Collect once to learn the checksums, and record them. */
async function collectAndRecord(...sources: Source[]) {
  writeLines('sources.jsonl', sources);
  const { text } = await evaluate('collect');
  const cases = sources.flatMap((source) => {
    const checksum = new RegExp(`^${source.caseId}: changed, (\\w{64})`, 'm').exec(text)?.[1];
    return checksum ? [describeCase(source, checksum)] : [];
  });
  writeLines('cases.jsonl', cases);
  return cases;
}

describe('collect real pull requests', () => {
  it('rebuilds the same files after the repository has moved on', async () => {
    const shop = new Repository('lab/shop');
    const base = shop.commit({ 'src/a.ts': 'one\n' });
    const head = shop.commit({ 'src/a.ts': 'two\n' });
    const [first] = await collectAndRecord(describeSource('lab/shop', base, head));

    shop.commit({ 'src/a.ts': 'three\n' });
    rmSync(join(directory, 'clones'), { recursive: true });
    rmSync(join(dataset, 'workspaces'), { recursive: true });
    const { status, text } = await evaluate('collect');

    expect(status).toBe(0);
    expect(text).toContain(`shop: complete, ${first!.checksum}`);
    expect(text).toContain('1 of 1 cases are complete.');
  });

  it('shows the reviewer nothing that came later', async () => {
    const shop = new Repository('lab/shop');
    const base = shop.commit({ 'src/a.ts': 'one\n' });
    const head = shop.commit({ 'src/a.ts': '// MARKER-ALLOWED\ntwo\n' });
    const later = shop.commit({ 'src/a.ts': 'MARKER-FIX\n', 'src/a.test.ts': 'MARKER-FIX\n' });
    await collectAndRecord(describeSource('lab/shop', base, head, { reference: `MARKER-REFERENCE ${later}` }));
    writeLines('labels.jsonl', [{ caseId: 'shop', labelledBy: 'human', labelledAt: '2026-12-28', defects: [] }]);

    const { files, revision, contents } = openWorkspace(dataset, 'shop');
    const input = await collectInput(describeChange({ baseSha: base, headSha: head, files }), revision, signal);
    const visible = JSON.stringify([files, [...contents], [...input.sources], input.bundles]);

    expect(visible).toContain('MARKER-ALLOWED');
    expect(visible).not.toContain('MARKER-FIX');
    expect(visible).not.toContain('MARKER-REFERENCE');
    expect([...contents.keys()]).toEqual(['src/a.ts']);
    expect(existsSync(join(dataset, 'workspaces/shop/files/.git'))).toBe(false);
  });

  it('describes every kind of change as GitHub does', async () => {
    const shop = new Repository('lab/shop');
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index}\n`).join('');
    const base = shop.commit({
      'edit.ts': 'a\nb',
      'gone.ts': 'x\n',
      'old.ts': lines,
      'move.ts': `${lines}!`,
      'é.ts': '1\n',
    });
    const head = shop.commit({
      ...{ 'edit.ts': 'a\nc', 'gone.ts': null, 'old.ts': null, 'new.ts': `${lines}more\n`, 'move.ts': null },
      ...{
        'moved.ts': `${lines}!`,
        'added.ts': 'diff --git a/x b/x\n@@ -1 +1 @@\n',
        'picture.png': '\0\u0001',
        'é.ts': '2\n',
      },
    });
    await collectAndRecord(describeSource('lab/shop', base, head));

    const { files } = openWorkspace(dataset, 'shop');
    expect(Object.fromEntries(files.map(({ filename, ...file }) => [filename, file]))).toEqual({
      'added.ts': { status: 'added', changes: 2, patch: '@@ -0,0 +1,2 @@\n+diff --git a/x b/x\n+@@ -1 +1 @@' },
      'edit.ts': {
        ...{ status: 'modified', changes: 2 },
        patch: '@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c\n\\ No newline at end of file',
      },
      'gone.ts': { status: 'removed', changes: 1, patch: '@@ -1 +0,0 @@\n-x' },
      'moved.ts': { status: 'renamed', previous_filename: 'move.ts', changes: 0 },
      'new.ts': {
        ...{ status: 'renamed', previous_filename: 'old.ts', changes: 1 },
        patch: '@@ -28,3 +28,4 @@ line 26\n line 27\n line 28\n line 29\n+more',
      },
      'picture.png': { status: 'added', changes: 0 },
      'é.ts': { status: 'modified', changes: 2, patch: '@@ -1 +1 @@\n-1\n+2' },
    });
  });

  it('does not depend on the Git settings of the computer', async () => {
    const shop = new Repository('lab/shop');
    const base = shop.commit({ 'a.ts': '1\n2\n3\n4\n5\n6\n7\n8\n', 'old.ts': 'one\ntwo\n' });
    const head = shop.commit({
      ...{ 'a.ts': '1\n2\n3\n4\n5\n6\n7\nx\n', 'old.ts': null, 'new.ts': 'one\ntwo\n' },
      '.gitattributes': '* text eol=crlf\n',
    });
    await collectAndRecord(describeSource('lab/shop', base, head));

    const settings = {
      'diff.context': '1',
      'diff.noprefix': 'true',
      'core.autocrlf': 'true',
      'color.ui': 'always',
      'diff.renames': 'false',
    };
    for (const [index, [name, value]] of Object.entries(settings).entries()) {
      vi.stubEnv(`GIT_CONFIG_KEY_${index + 1}`, name);
      vi.stubEnv(`GIT_CONFIG_VALUE_${index + 1}`, value);
    }
    vi.stubEnv('GIT_CONFIG_COUNT', String(Object.keys(settings).length + 1));
    expect((await evaluate('collect')).status).toBe(0);
    expect(readFileSync(join(dataset, 'workspaces/shop/files/a.ts'), 'utf8')).not.toContain('\r');
  });

  it('compares with the merge base, not with the newest commit of the target branch', async () => {
    const shop = new Repository('lab/shop');
    const start = shop.commit({ 'a.ts': 'one\n' });
    const base = shop.commit({ 'other.ts': 'later work\n' });
    shop.git('checkout', '--quiet', '-b', 'topic', start);
    const head = shop.commit({ 'a.ts': 'two\n' });

    await collectAndRecord(describeSource('lab/shop', base, head, { mergeBaseSha: start }));
    expect(openWorkspace(dataset, 'shop').files.map(({ filename }) => filename)).toEqual(['a.ts']);

    writeLines('sources.jsonl', [describeSource('lab/shop', base, head)]);
    const wrong = await evaluate('collect');
    expect(wrong).toMatchObject({ status: 2, text: expect.stringContaining(`The merge base is ${start}`) });
  });

  it('keeps the other cases if a commit is missing, and never uses a newer one', async () => {
    const shop = new Repository('lab/shop');
    const base = shop.commit({ 'a.ts': 'one\n' });
    const head = shop.commit({ 'a.ts': 'two\n' });
    const missing = 'f'.repeat(40);
    const good = describeSource('lab/shop', base, head);
    await collectAndRecord(good);
    mkdirSync(join(dataset, 'workspaces/lost/files'), { recursive: true });
    writeLines('sources.jsonl', [describeSource('lab/shop', base, missing, { caseId: 'lost' }), good]);

    const { status, text } = await evaluate('collect');
    expect(status).toBe(2);
    expect(text).toMatch(/^lost: failed, .*f{40}/m);
    expect(text).toMatch(/^shop: complete/m);
    expect(text).toContain('1 of 2 cases are complete.');
    expect(existsSync(join(dataset, 'workspaces/lost'))).toBe(false);
  });

  it('leaves out excluded sources and links, and reports changed inputs', async () => {
    const shop = new Repository('lab/shop');
    const base = shop.commit({ 'a.ts': 'one\n' });
    symlinkSync('/etc/passwd', join(shop.path, 'link.ts'));
    const head = shop.commit({ 'a.ts': 'two\n' });
    const accepted = describeSource('lab/shop', base, head);
    const uses = { ...accepted.uses, localEvaluation: 'unclear' } as const;
    const excluded = describeSource('lab/closed', base, head, {
      uses,
      disposition: 'quarantined',
      reason: 'No license.',
    });
    const [recorded] = await collectAndRecord(accepted, excluded);
    expect([...openWorkspace(dataset, 'shop').contents.keys()]).toEqual(['a.ts']);
    expect(await evaluate('collect')).toMatchObject({
      status: 0,
      text: expect.stringContaining('closed is quarantined: No license.'),
    });

    writeLines('cases.jsonl', [{ ...recorded!, checksum: 'another' }]);
    expect(await evaluate('collect')).toMatchObject({
      status: 2,
      text: expect.stringMatching(/shop: changed, \w{64}, The files changed\. The recorded checksum is another\./),
    });

    writeLines('cases.jsonl', [{ ...recorded!, headSha: base }]);
    expect((await evaluate('collect')).text).toContain('name different commits');

    writeLines('sources.jsonl', [{ ...excluded, disposition: 'accepted' }]);
    await expect(evaluate('collect')).rejects.toThrow('needs the permission for local evaluation');
    writeLines('sources.jsonl', [accepted, accepted]);
    await expect(evaluate('collect')).rejects.toThrow('The source shop exists twice.');
  });

  it('refuses file names that lead out of the workspace', async () => {
    const shop = new Repository('lab/shop');
    const base = shop.commit({ 'a.ts': 'one\n' });
    const blob = shop.git('rev-parse', 'HEAD:a.ts');
    // Git itself does not create such a tree, but a server can send one.
    const entry = Buffer.concat([Buffer.from('100644 ..\\evil.ts\0'), Buffer.from(blob, 'hex')]);
    const options = { cwd: shop.path, input: entry };
    const tree = execFileSync('git', ['hash-object', '-t', 'tree', '-w', '--literally', '--stdin'], options);
    const head = shop.git('commit-tree', tree.toString().trim(), '-p', base, '-m', 'Evil');
    shop.git('update-ref', 'refs/heads/evil', head);

    writeLines('sources.jsonl', [describeSource('lab/shop', base, head)]);
    const { status, text } = await evaluate('collect');
    expect(status).toBe(2);
    expect(text).toMatch(/The file name .*evil\.ts.* is not safe/);
    expect(existsSync(join(dataset, 'workspaces/shop'))).toBe(false);
  });
});

describe('check suggested defects', () => {
  const suggest = (defectId: string, rootCause = 'The value is wrong.') => ({
    ...{ defectId, severity: 'medium' as const, location: { path: 'a.ts', startLine: 1, endLine: 1 } },
    ...{ rootCause, trigger: 'Always.', impact: 'A wrong result.', references: ['finding-0'], checked: 'Read it.' },
  });
  const describeDraft = (caseId: string, ...defects: Draft['defects']): Draft => ({
    ...{ caseId, preparedBy: 'model', preparedAt: '2026-12-28', defects, leftOut: [] },
  });

  beforeEach(async () => {
    const sources = ['lab/shop', 'lab/bank'].map((name) => {
      const repository = new Repository(name);
      const base = repository.commit({ 'a.ts': 'one\n' });
      return describeSource(name, base, repository.commit({ 'a.ts': `two ${name} \u001B[2J\n` }));
    });
    await collectAndRecord(...sources);
    writeFileSync(join(dataset, 'dataset.json'), '{"version":"1"}');
    writeLines('drafts.jsonl', [
      describeDraft('shop', suggest('shop-1'), suggest('shop-2')),
      describeDraft('bank', suggest('bank-1')),
    ]);
  });

  it('turns only confirmed suggestions into labels, and only for finished cases', async () => {
    const first = await evaluate('label', ['maybe', 'h', ' ', 'Users lose data.', 'n', 'Intended.', 'q']);
    expect(first).toMatchObject({ status: 2, questions: { length: 7 } });
    expect(first.text).toContain('Please choose one of the listed answers.');
    expect(first.text).toContain('Suggested severity: medium');
    expect(first.text).toContain('two lab/shop');
    expect(first.text).not.toContain('\u001B');
    expect(first.text).toContain('shop has its labels: 1 of 2 suggestions are defects.');
    expect(first.text).toContain('1 of 2 cases have labels. 1 suggestions are open.');
    expect(readAll<Labels>('labels.jsonl')).toEqual([
      {
        ...{ caseId: 'shop', labelledBy: 'human', labelledAt: expect.any(String) },
        defects: [
          {
            ...{ defectId: 'shop-1', severity: 'high', location: { path: 'a.ts', startLine: 1, endLine: 1 } },
            ...{ rootCause: 'The value is wrong.', trigger: 'Always.', impact: 'A wrong result.' },
          },
        ],
      },
    ]);
    expect(readAll<LabelCheck>('checks.jsonl')).toMatchObject([
      {
        defectId: 'shop-1',
        checkedBy: 'human',
        validity: 'confirmed',
        severity: 'high',
        rationale: 'Users lose data.',
      },
      { defectId: 'shop-2', checkedBy: 'human', validity: 'refuted', severity: null, rationale: 'Intended.' },
    ]);
    expect(readDataset(dataset, 'development').provisional).toEqual(['bank']);

    const second = await evaluate('label', ['y']);
    expect(second).toMatchObject({ status: 0, questions: [expect.any(String)] });
    expect(second.text).not.toContain('shop-1');
    expect(readDataset(dataset, 'development').labels.get('bank')!.defects).toMatchObject([
      { defectId: 'bank-1', severity: 'medium' },
    ]);
  });

  it('uses unchecked suggestions during development, and says so', async () => {
    const before = readDataset(dataset, 'development');
    expect(before.provisional).toEqual(['bank', 'shop']);
    expect(before.labels.get('shop')).toEqual({
      ...{ caseId: 'shop', labelledBy: 'model', labelledAt: '2026-12-28' },
      defects: ['shop-1', 'shop-2'].map((defectId) => ({
        ...{ defectId, severity: 'medium', location: { path: 'a.ts', startLine: 1, endLine: 1 } },
        ...{ rootCause: 'The value is wrong.', trigger: 'Always.', impact: 'A wrong result.' },
      })),
    });
    const validate = () => validateDataset('development');
    expect(await validate()).toContain('PROVISIONAL. No person has checked the labels of 2 cases: bank, shop.');

    // The answers of a person replace the suggestions, also the refuted ones.
    await evaluate('label', ['n', 'Intended.', 'n', 'Intended.', 'y']);
    const after = readDataset(dataset, 'development');
    expect(after).toMatchObject({ provisional: [], checksum: before.checksum });
    expect(after.labelsChecksum).not.toBe(before.labelsChecksum);
    expect(after.labels.get('shop')!.defects).toEqual([]);
    expect(await validate()).not.toContain('PROVISIONAL');
  });

  it('never uses suggestions for a final result, and takes no labels of a model from the labels file', () => {
    const cases = readAll<EvaluationCase>('cases.jsonl');
    writeLines(
      'cases.jsonl',
      cases.map((one) => ({ ...one, partition: 'final' })),
    );
    expect(() => readDataset(dataset, 'final')).toThrow('bank has no labels.');
    writeLines('labels.jsonl', [{ caseId: 'shop', labelledBy: 'model', labelledAt: '2026-12-28', defects: [] }]);
    expect(() => readDataset(dataset, 'final')).toThrow('labels.jsonl, line 1');
  });

  it('keeps answers after a stop in the middle, and asks again about a changed suggestion', async () => {
    expect((await evaluate('label', ['y', null])).questions).toHaveLength(2);
    expect(existsSync(join(dataset, 'labels.jsonl'))).toBe(false);
    const changed = suggest('shop-1', 'Another cause.');
    writeLines('drafts.jsonl', [describeDraft('shop', changed, suggest('shop-2'))]);
    const again = await evaluate('label', ['y', 'y']);
    expect(again.text).toContain('Another cause.');
    expect(readAll<Labels>('labels.jsonl')[0]!.defects).toHaveLength(2);

    rmSync(join(dataset, 'labels.jsonl'));
    // The saved answers are enough to write the labels again.
    expect(await evaluate('label', [])).toMatchObject({ status: 2, questions: [] });
    expect(readAll<Labels>('labels.jsonl')).toHaveLength(1);
  });

  it('keeps a case open after a skip, and leaves out what cannot be settled', async () => {
    const { text } = await evaluate('label', ['s', 'u', 'A test on Windows.', 'y']);
    expect(text).toContain('1 of 2 cases have labels. 1 suggestions are open.');
    expect(readAll<Labels>('labels.jsonl').map(({ caseId }) => caseId)).toEqual(['bank']);
    await evaluate('label', ['y']);
    expect(readAll<Labels>('labels.jsonl')[1]!.defects.map(({ defectId }) => defectId)).toEqual(['shop-1']);
    expect(readAll<LabelCheck>('checks.jsonl')[0]).toMatchObject({
      validity: 'unresolved',
      rationale: 'A test on Windows.',
    });
  });

  it('continues a file whose last line has no line break', async () => {
    const own = { caseId: 'shop', labelledBy: 'human', labelledAt: '2026-12-28', defects: [] };
    writeFileSync(join(dataset, 'labels.jsonl'), JSON.stringify(own));
    expect((await evaluate('label', ['y'])).status).toBe(0);
    expect(readAll<Labels>('labels.jsonl').map(({ caseId }) => caseId)).toEqual(['shop', 'bank']);
  });

  it('refuses changed files, unknown cases, repeated suggestions, and a missing terminal', async () => {
    await expect(evaluate('label')).rejects.toThrow('needs a terminal');
    writeLines('drafts.jsonl', [describeDraft('shop', suggest('same'), suggest('same'))]);
    await expect(evaluate('label', [])).rejects.toThrow('The draft same exists twice.');
    writeLines('drafts.jsonl', [describeDraft('other', suggest('other-1'))]);
    await expect(evaluate('label', [])).rejects.toThrow('cases.jsonl has no case other.');
    writeFileSync(join(dataset, 'workspaces/bank/files/a.ts'), 'changed');
    await expect(evaluate('label', [])).rejects.toThrow('The files of bank do not have the recorded checksum.');
  });
});

describe('pilot inventory', () => {
  const read = <T>(file: string) =>
    readFileSync(join(PILOT, file), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);

  it('has a decision for all eleven candidates, and a case for each accepted one', () => {
    const sources = readSources(PILOT);
    const cases = read<EvaluationCase>('cases.jsonl');
    expect(sources).toHaveLength(11);
    const accepted = sources.filter(({ disposition }) => disposition === 'accepted');
    expect(cases.map(({ caseId, baseSha, headSha }) => [caseId, baseSha, headSha])).toEqual(
      accepted.map(({ caseId, baseSha, headSha }) => [caseId, baseSha, headSha]),
    );
    for (const { partition, group } of cases) {
      expect(partition).toBe('development');
      expect(accepted.map(({ repository }) => repository)).toContain(group);
    }
  });

  it('accounts for every finding of the benchmark exactly once', () => {
    const drafts = readDrafts(PILOT);
    const sources = readSources(PILOT).filter(({ disposition }) => disposition === 'accepted');
    expect(drafts.map(({ caseId }) => caseId).sort()).toEqual(sources.map(({ caseId }) => caseId).sort());
    for (const { caseId, reference, referenceCategories } of sources) {
      if (!reference.startsWith('ReviewBench')) continue;
      const { defects, leftOut } = drafts.find((draft) => draft.caseId === caseId)!;
      const used = [...defects, ...leftOut]
        .flatMap(({ references }) => references)
        .filter((name) => name.startsWith('finding-'));
      const count = Object.values(referenceCategories).reduce((sum, one) => sum + one, 0);
      expect(used.toSorted()).toEqual(Array.from({ length: count }, (_, index) => `finding-${index}`).sort());
    }
  });
});
