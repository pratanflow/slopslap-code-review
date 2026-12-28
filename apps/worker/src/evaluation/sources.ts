import { join } from 'node:path';
import { z } from 'zod';
import { EvaluationError, findRepeated, readLines } from './dataset.js';

const text = z.string().min(1);
const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const sha = z.string().regex(/^[0-9a-f]{40}$/);
const permission = z.enum(['permitted', 'unclear', 'not-checked']);

/** One examined pull request, with the decision about its use (dataset.md, section 2.4). */
const source = z
  .strictObject({
    caseId: id,
    repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    pullRequest: z.int().positive(),
    /** Where the commits come from. It can be a mirror. */
    remote: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/),
    baseSha: sha,
    headSha: sha,
    mergeBaseSha: sha,
    /** The time of the last reviewed commit. Everything later is unknown to the reviewer. */
    cutoff: z.iso.datetime({ offset: true }),
    /** What says which defects the change has. */
    reference: text,
    /** Number of changed files by language. */
    changedFiles: z.record(z.string(), z.int().positive()),
    referenceCategories: z.record(z.string(), z.int().positive()),
    /** Of the repository at the reviewed commit, not of the benchmark. */
    license: text.nullable(),
    uses: z.strictObject({
      localEvaluation: permission,
      hostedEvaluation: permission,
      training: permission,
      redistribution: permission,
    }),
    disposition: z.enum(['accepted', 'quarantined', 'rejected']),
    reason: text,
  })
  .refine(({ disposition, uses }) => disposition !== 'accepted' || uses.localEvaluation === 'permitted', {
    error: 'An accepted source needs the permission for local evaluation.',
  });
export type Source = z.infer<typeof source>;

export function readSources(directory: string): Source[] {
  const sources = readLines(join(directory, 'sources.jsonl'), source);
  const [repeated] = findRepeated(sources.map(({ caseId }) => caseId));
  if (repeated) throw new EvaluationError(`The source ${repeated} exists twice.`);
  return sources;
}
