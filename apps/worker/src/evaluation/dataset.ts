import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RevisionFiles } from '@slopslap/backend';
import { z } from 'zod';

/** What the operator can correct, such as a missing label. Shown without a stack. */
export class EvaluationError extends Error {}

export const PARTITIONS = ['smoke', 'development', 'final'] as const;
export type Partition = (typeof PARTITIONS)[number];

const text = z.string().min(1);
/** Also the name of a folder, so it must not lead out of the dataset. */
const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const severity = z.enum(['critical', 'high', 'medium', 'low']);

/** One change to review. Nothing here may tell the reviewer what is wrong with it. */
export const evaluationCase = z.strictObject({
  caseId: id,
  source: z.enum(['synthetic', 'pull-request']),
  /** Forks, related repositories, and variants of a synthetic case share a group. */
  group: text,
  partition: z.enum(PARTITIONS),
  language: z.enum(['typescript', 'python']),
  baseSha: text,
  headSha: text,
  /** Of the change and all files. A changed input is a different case. */
  checksum: z.string(),
  provenance: z.strictObject({
    origin: text,
    license: text,
    /** What the source permits. A hosted model needs its own permission. */
    permittedUses: z.array(z.enum(['local-evaluation', 'hosted-evaluation'])).min(1),
    collectedAt: z.iso.date(),
    notes: z.string().optional(),
  }),
});
export type EvaluationCase = z.infer<typeof evaluationCase>;

const referenceDefect = z.strictObject({
  defectId: id,
  severity,
  location: z.strictObject({ path: text, startLine: z.int().positive(), endLine: z.int().positive() }),
  rootCause: text,
  trigger: text,
  impact: text,
});
export type ReferenceDefect = z.infer<typeof referenceDefect>;

/** The independent answer for one case. An empty list says that somebody looked and found nothing. */
export const labels = z.strictObject({
  caseId: id,
  labelledBy: z.enum(['human', 'fixture']),
  labelledAt: z.iso.date(),
  defects: z.array(referenceDefect),
});
export type Labels = z.infer<typeof labels>;

const change = z.strictObject({
  files: z.array(
    z.strictObject({
      filename: text,
      previous_filename: text.optional(),
      status: text,
      changes: z.int().nonnegative(),
      patch: z.string().optional(),
    }),
  ),
});

export type ChangeFile = z.infer<typeof change>['files'][number];

export interface Dataset {
  directory: string;
  version: string;
  /** Of what the reviewer sees. A run and its later scoring must use the same. */
  checksum: string;
  /** Labels can be corrected later, and saved runs scored again without another review. */
  labelsChecksum: string;
  cases: EvaluationCase[];
  labels: Map<string, Labels>;
}

/** Read one partition of a dataset, and check everything that would make its result worthless (FR-EVAL-003). */
export function readDataset(directory: string, partition: Partition): Dataset {
  const { version } = parseJson(
    z.strictObject({ version: text }),
    readText(join(directory, 'dataset.json')),
    'dataset.json',
  );
  const cases = readLines(join(directory, 'cases.jsonl'), evaluationCase);
  const allLabels = readLines(join(directory, 'labels.jsonl'), labels);

  const problems = [
    ...findRepeated(cases.map(({ caseId }) => caseId)).map((name) => `The case ${name} exists twice.`),
    ...findRepeated(allLabels.map(({ caseId }) => caseId)).map((name) => `The labels of ${name} exist twice.`),
    ...findRepeated(allLabels.flatMap(({ defects }) => defects.map(({ defectId }) => defectId))).map(
      (name) => `The reference defect ${name} exists twice.`,
    ),
    ...findLeaks(cases),
  ];
  const known = new Set(cases.map(({ caseId }) => caseId));
  for (const { caseId } of allLabels)
    if (!known.has(caseId)) problems.push(`The labels of ${caseId} belong to no case.`);

  const byCase = new Map(allLabels.map((one) => [one.caseId, one]));
  const selected = cases.filter((one) => one.partition === partition);
  if (selected.length === 0) problems.push(`The partition "${partition}" has no cases.`);
  for (const { caseId, checksum } of selected) {
    const own = byCase.get(caseId);
    if (!own) problems.push(`${caseId} has no labels.`);
    if (own?.labelledBy === 'fixture' && partition !== 'smoke') problems.push(`${caseId} has no labels from a person.`);
    const actual = checksumOf(join(directory, 'workspaces', caseId));
    if (actual !== checksum)
      problems.push(`The files of ${caseId} do not have the recorded checksum. They have ${actual}.`);
    if (!own?.defects.length) continue;
    const { contents } = openWorkspace(directory, caseId);
    for (const { defectId, location } of own.defects) {
      const source = contents.get(location.path);
      const isInside =
        source !== undefined && location.startLine <= location.endLine && location.endLine <= source.split('\n').length;
      if (!isInside) problems.push(`${defectId} points to lines that ${caseId} does not have.`);
    }
  }
  if (problems.length > 0) throw new EvaluationError(problems.join('\n'));

  const relevant = selected.toSorted((a, b) => a.caseId.localeCompare(b.caseId, 'en'));
  const relevantLabels = relevant.map(({ caseId }) => byCase.get(caseId)!);
  return {
    directory,
    version,
    checksum: hash(JSON.stringify(relevant.map((one) => [one.caseId, one.baseSha, one.headSha, one.checksum]))),
    labelsChecksum: hash(JSON.stringify(relevantLabels)),
    cases: relevant,
    labels: new Map(relevantLabels.map((one) => [one.caseId, one])),
  };
}

/** Stop before code is sent to a model whose source does not allow that (dataset.md, section 15). */
export function requireHostedUse({ cases }: Dataset): void {
  const forbidden = cases.filter(({ provenance }) => !provenance.permittedUses.includes('hosted-evaluation'));
  if (forbidden.length === 0) return;
  const names = forbidden.map(({ caseId }) => caseId).join(', ');
  throw new EvaluationError(`These cases must not be sent to a hosted model: ${names}.`);
}

/** Related cases in two partitions would let the development influence the final result (dataset.md, section 12). */
function findLeaks(cases: EvaluationCase[]): string[] {
  const problems: string[] = [];
  for (const [index, one] of cases.entries()) {
    for (const other of cases.slice(index + 1)) {
      const names = `${one.caseId} and ${other.caseId}`;
      if (one.checksum === other.checksum) problems.push(`${names} are the same change.`);
      if (one.group === other.group && one.partition !== other.partition) {
        problems.push(`${names} are related, but in different partitions.`);
      }
    }
  }
  return problems;
}

/** Open what the reviewer may see. The labels are in another folder, and links could lead there. */
export function openWorkspace(directory: string, caseId: string) {
  const workspace = join(directory, 'workspaces', caseId);
  const contents = readTree(join(workspace, 'files'));
  const revision: RevisionFiles = {
    sizes: new Map([...contents].map(([path, content]) => [path, Buffer.byteLength(content)])),
    isComplete: true,
    async read(path) {
      const content = contents.get(path);
      if (content === undefined) throw new EvaluationError(`${caseId} has no file ${path}.`);
      return content;
    },
  };
  const { files } = parseJson(change, readText(join(workspace, 'change.json')), `The change of ${caseId}`);
  return { files, revision, contents };
}

function readTree(root: string): Map<string, string> {
  let entries;
  try {
    entries = readdirSync(root, { recursive: true, withFileTypes: true });
  } catch {
    throw new EvaluationError(`${root} cannot be read.`);
  }
  // This leaves out symbolic links.
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const relative = (path: string) => path.slice(root.length + 1).replaceAll('\\', '/');
  return new Map(paths.sort().map((path) => [relative(path), readFileSync(path, 'utf8')]));
}

export function checksumOf(workspace: string): string {
  const files = [...readTree(join(workspace, 'files'))].sort(([a], [b]) => (a < b ? -1 : 1));
  return hash(JSON.stringify([readText(join(workspace, 'change.json')), files]));
}

export const hash = (content: string) => createHash('sha256').update(content).digest('hex');

export function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new EvaluationError(`${path} cannot be read.`);
  }
}

export function readLines<T>(path: string, schema: z.ZodType<T>): T[] {
  const lines = readText(path).split('\n');
  return lines.flatMap((line, index) => (line.trim() ? [parseJson(schema, line, `${path}, line ${index + 1}`)] : []));
}

export function parseJson<T>(schema: z.ZodType<T>, content: string, name: string): T {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw new EvaluationError(`${name} is not valid JSON.`);
  }
  const result = schema.safeParse(value);
  if (!result.success) throw new EvaluationError(`${name} is not valid.\n${z.prettifyError(result.error)}`);
  return result.data;
}

export function findRepeated(names: string[]): string[] {
  return [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
}
