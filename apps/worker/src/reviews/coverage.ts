import type { CoverageGap, InferenceFailure, Review } from '@slopslap/backend';
import type { Bundle, ReviewInput } from '../context/review-input.js';

/** How much of a change was reviewed (NFR-REL-001). */
export interface Coverage {
  status: 'completed' | 'partial' | 'failed';
  /** Without files that are not reviewed on purpose, such as images and files with credentials. */
  filesTotal: number;
  filesReviewed: number;
  gaps: CoverageGap[];
}

export interface BundleResult {
  bundle: Bundle;
  /** Why the review of the bundle is not finished, or null if it is. */
  failure: InferenceFailure | 'temporary' | null;
  /** Some claims were verified, even if the bundle is not finished. */
  hasVerdicts: boolean;
  gaps: CoverageGap[];
}

/** These changes should have been reviewed. Other gaps only mean less context, or a file that no review reads. */
const NOT_REVIEWED: CoverageGap['reason'][] = ['diff-too-large', 'change-not-reviewed', 'review-failed'];

export function measureCoverage({ bundles, gaps }: ReviewInput, results: BundleResult[]): Coverage {
  const failed = results.flatMap(({ bundle, failure }) =>
    failure ? bundle.files.map(({ path }): CoverageGap => ({ reason: 'review-failed', path, cause: failure })) : [],
  );
  const all = [...gaps, ...results.flatMap((result) => result.gaps), ...failed];
  const notReviewed = new Set(
    all.flatMap((gap) => ('path' in gap && NOT_REVIEWED.includes(gap.reason) ? [gap.path] : [])),
  );
  const files = new Set([...bundles.flatMap((bundle) => bundle.files.map(({ path }) => path)), ...notReviewed]);
  const filesReviewed = files.size - notReviewed.size;

  const isComplete = notReviewed.size === 0 && !all.some(({ reason }) => reason === 'file-limit');
  const hasResults = filesReviewed > 0 || results.some(({ hasVerdicts }) => hasVerdicts);
  return {
    status: isComplete ? 'completed' : hasResults ? 'partial' : 'failed',
    filesTotal: files.size,
    filesReviewed,
    gaps: all,
  };
}

/** Read the saved result of a finished analysis, or return undefined if there is none. */
export function readCoverage({ outcome, filesTotal, filesReviewed, gaps }: Review): Coverage | undefined {
  if (outcome === null) return undefined;
  return { status: outcome, filesTotal, filesReviewed, gaps } as Coverage;
}
