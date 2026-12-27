import type { Finding } from './generated/prisma/client.js';

export interface ReportGroups<T> {
  defects: T[];
  advisories: T[];
  /** Claims that the checks could neither confirm nor refute. */
  unresolved: T[];
}

/**
 * Choose what a report shows. The GitHub summary and the dashboard both use this, so their counts agree
 * (FR-REPORT-001). Refuted claims are left out, and so are claims whose checks did not finish, which the coverage
 * discloses.
 */
export function groupFindings<T extends Pick<Finding, 'kind' | 'outcome'>>(findings: T[]): ReportGroups<T> {
  const valid = findings.filter(({ outcome }) => outcome === 'valid');
  return {
    defects: valid.filter(({ kind }) => kind === 'defect'),
    advisories: valid.filter(({ kind }) => kind === 'advisory'),
    unresolved: findings.filter(({ outcome }) => outcome === 'unresolved'),
  };
}
