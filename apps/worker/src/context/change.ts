import type { Comparison, InferenceFailure } from '@slopslap/backend';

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
  | { reason: 'file-limit' }
  /** The repository has more files than GitHub lists, so imported files may be missing. */
  | { reason: 'incomplete-file-list' }
  /** The file exists to hold credentials, so it was not read. */
  | { reason: 'sensitive-file'; path: string }
  /** Credential values in this file were hidden from the review. */
  | { reason: 'secret-hidden'; path: string }
  /** Only the changed lines are available, not the whole file. */
  | { reason: 'file-too-large'; path: string }
  /** The change to this file did not fit into a request, so it was not reviewed. */
  | { reason: 'change-not-reviewed'; path: string }
  /** A model could not finish the review of this file. "temporary" means that every retry failed too. */
  | { reason: 'review-failed'; path: string; cause: InferenceFailure | 'temporary' }
  /** The full file was left out, because the review or a request already holds as much as it may. */
  | { reason: 'context-limit'; path: string }
  /** The file imports another one that does not exist in this revision, such as generated code. */
  | { reason: 'missing-dependency'; path: string; specifier: string }
  /** The language is not supported, so the files it depends on are unknown. */
  | { reason: 'imports-not-followed'; path: string };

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
