export interface PatchLine {
  type: 'hunk' | 'added' | 'removed' | 'unchanged';
  /** The line in the new version of the file. Hunk headers and removed lines have none. */
  number?: number;
  text: string;
}

/** Read a diff in unified format. */
export function* readPatch(patch: string): Generator<PatchLine> {
  let next = 0;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    const text = line.slice(1);
    if (hunk) {
      next = Number(hunk[1]);
      yield { type: 'hunk', text: line };
    } else if (line.startsWith('-')) yield { type: 'removed', text };
    else if (line.startsWith('+')) yield { type: 'added', number: next++, text };
    else if (line.startsWith(' ')) yield { type: 'unchanged', number: next++, text };
  }
}
