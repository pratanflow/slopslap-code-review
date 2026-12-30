import type { Finding } from './generated/prisma/client.js';

export interface ReportGroups<T> {
  defects: T[];
  advisories: T[];
  /** Claims that the checks could neither confirm nor refute. */
  unresolved: T[];
  /** Findings of any kind that a person dismissed as intended behavior (FR-FEEDBACK-002). */
  dismissed: T[];
}

/**
 * Choose what a report shows. The GitHub summary and the dashboard both use this, so their counts agree
 * (FR-REPORT-001). Refuted claims are left out, and so are claims that repeat another one, and claims whose checks did not
 * finish, which the coverage discloses.
 */
export function groupFindings<T extends Pick<Finding, 'kind' | 'outcome' | 'duplicateOfId'> & { dismissal: object | null }>(
  findings: T[],
): ReportGroups<T> {
  const shown = findings.filter(
    ({ outcome, duplicateOfId }) => duplicateOfId === null && (outcome === 'valid' || outcome === 'unresolved'),
  );
  const active = shown.filter(({ dismissal }) => dismissal === null);
  const valid = active.filter(({ outcome }) => outcome === 'valid');
  return {
    defects: valid.filter(({ kind }) => kind === 'defect'),
    advisories: valid.filter(({ kind }) => kind === 'advisory'),
    unresolved: active.filter(({ outcome }) => outcome === 'unresolved'),
    dismissed: shown.filter(({ dismissal }) => dismissal !== null),
  };
}
