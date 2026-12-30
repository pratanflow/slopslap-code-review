import type { InferenceFailure } from './generated/prisma/client.js';

/** Part of the change that the review cannot see. The report must disclose it (FR-REVIEW-001). */
export type CoverageGap =
  /** GitHub leaves out diffs that are too large. */
  | { reason: 'diff-too-large'; path: string }
  /** Usually a binary file. */
  | { reason: 'no-text-diff'; path: string }
  /** A tool writes the file, such as a lock file, so nobody would correct it by hand. */
  | { reason: 'generated-file'; path: string }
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

const GAP_TEXTS: Record<Exclude<CoverageGap['reason'], 'review-failed'>, string> = {
  'diff-too-large': 'The change is too large for GitHub to provide',
  'change-not-reviewed': 'The change is too large for one request',
  'file-limit': 'The change has more files than GitHub lists, so some files may be missing here',
  'no-text-diff': 'No text to review, such as an image',
  'generated-file': 'Not reviewed, because a tool writes the file',
  'sensitive-file': 'Not read, because the file is meant for credentials',
  'secret-hidden': 'Credentials in the file were hidden from the review',
  'file-too-large': 'Only the changed lines were read, because the file is too large',
  'context-limit': 'The rest of the file was left out, because the review reached its size limit',
  'incomplete-file-list': 'The repository has more files than GitHub lists, so imported files may be missing',
  'missing-dependency': 'An imported file was not found',
  'imports-not-followed': 'Imports were not followed, because the language is not supported',
};
const FAILURE_TEXTS = {
  temporary: 'The AI provider did not answer, even after several attempts',
  unroutable: 'No AI provider met the privacy rules, so nothing was sent',
  unusable: 'The AI model gave no usable answer',
  rejected: 'The AI provider refused the request',
};
/** The change itself was not reviewed. Other gaps only mean less context. */
const NOT_REVIEWED: CoverageGap['reason'][] = [
  'diff-too-large',
  'change-not-reviewed',
  'review-failed',
  'file-limit',
  'no-text-diff',
  'generated-file',
  'sensitive-file',
];

/** Explain a gap to a reader. The GitHub summary and the dashboard both use this, so they say the same. */
export function describeGap(gap: CoverageGap) {
  return {
    /** Null if the gap is not about one file. */
    path: 'path' in gap ? gap.path : null,
    text: gap.reason === 'review-failed' ? FAILURE_TEXTS[gap.cause] : GAP_TEXTS[gap.reason],
    /** The import that was not found. */
    specifier: 'specifier' in gap ? gap.specifier : null,
    /** The change itself was reviewed, only with less context. */
    isReviewed: !NOT_REVIEWED.includes(gap.reason),
  };
}
