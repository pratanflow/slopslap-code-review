import { z } from 'zod';

// Limits such as a smallest number are left out, because some providers reject them in the form of an answer.
export const lineRange = z.object({ path: z.string(), startLine: z.number(), endLine: z.number() });
/** Lines that support a claim, and what they do. */
export const evidence = lineRange.extend({ observation: z.string() });

export type LineRange = z.infer<typeof lineRange>;
export type Evidence = z.infer<typeof evidence>;

/** Whether a model saw these lines. It has no basis for a statement about any others. */
export function wasShown({ path, startLine, endLine }: LineRange, shown: Map<string, Set<number>>): boolean {
  const lines = shown.get(path);
  // Checking both ends is enough to reject invented lines, and also works for ranges across two parts of a diff.
  return lines !== undefined && startLine <= endLine && lines.has(startLine) && lines.has(endLine);
}
