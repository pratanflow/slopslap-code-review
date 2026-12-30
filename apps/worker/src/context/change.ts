import type { Comparison, CoverageGap } from '@slopslap/backend';
import { isGenerated } from './generated.js';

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

/** A changed file that a tool writes, such as a lock file. Without a patch, GitHub left it out. */
export interface SkippedFile {
  path: string;
  patch?: string;
}

/** What one revision of a pull request changes. */
export interface Change {
  /** The commit that the pull request started from. */
  baseSha: string;
  headSha: string;
  files: ChangedFile[];
  skipped: SkippedFile[];
  gaps: CoverageGap[];
}

/** Separate the files that can be reviewed from those that cannot. */
export function describeChange({ baseSha, headSha, files }: Comparison): Change {
  const change: Change = { baseSha, headSha, files: [], skipped: [], gaps: [] };
  for (const { filename: path, previous_filename: previousPath, status, changes, patch } of files) {
    if (isGenerated(path)) {
      change.skipped.push({ path, patch });
      change.gaps.push({ reason: 'generated-file', path });
    } else if (patch !== undefined || (status === 'renamed' && changes === 0)) {
      change.files.push({ path, ...(previousPath && { previousPath }), status, patch: patch ?? '' });
    } else {
      change.gaps.push({ reason: changes > 0 ? 'diff-too-large' : 'no-text-diff', path });
    }
  }
  if (files.length >= MAX_LISTED_FILES) change.gaps.push({ reason: 'file-limit' });
  return change;
}
