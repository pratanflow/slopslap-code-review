import type { Comparison } from '@slopslap/backend';

/** The most files that GitHub lists in one comparison. It gives no sign that it left out others. */
const MAX_LISTED_FILES = 300;

export interface ChangedFile {
  path: string;
  /** Where the file was before, if it was renamed. */
  previousPath?: string;
  status: string;
  /** The changed lines in unified diff format. Empty if the file was only renamed. */
  patch: string;
}

/** Part of the change that the review cannot see. The report must disclose it (FR-REVIEW-001). */
export type CoverageGap =
  /** GitHub leaves out diffs that are too large. */
  | { reason: 'diff-too-large'; path: string }
  /** Usually a binary file. */
  | { reason: 'no-text-diff'; path: string }
  /** There may be more files than GitHub lists. */
  | { reason: 'file-limit' };

/** What one revision of a pull request changes. */
export interface Change {
  /** The commit that the pull request started from. */
  baseSha: string;
  headSha: string;
  files: ChangedFile[];
  gaps: CoverageGap[];
}

/** Separate the files that can be reviewed from those that cannot. */
export function describeChange({ baseSha, headSha, files }: Comparison): Change {
  const change: Change = { baseSha, headSha, files: [], gaps: [] };
  for (const { filename: path, previous_filename: previousPath, status, changes, patch } of files) {
    if (patch !== undefined || (status === 'renamed' && changes === 0)) {
      change.files.push({ path, ...(previousPath && { previousPath }), status, patch: patch ?? '' });
    } else {
      change.gaps.push({ reason: changes > 0 ? 'diff-too-large' : 'no-text-diff', path });
    }
  }
  if (files.length >= MAX_LISTED_FILES) change.gaps.push({ reason: 'file-limit' });
  return change;
}
