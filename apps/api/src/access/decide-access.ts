export type Permission = 'none' | 'read' | 'write' | 'admin';

/** What GitHub currently reports about one user and one repository. */
export interface AccessEvidence {
  /** The user's highest permission from any source, including public visibility. */
  effective: Permission;
  /** The user owns the repository, or is an owner of the organization that does. */
  isOwner: boolean;
  /** The user was added to the repository individually. */
  hasDirectGrant: boolean;
  /** The user is an active member of a team that was added to the repository. */
  hasTeamGrant: boolean;
}

/** Decide what the user may do with the repository's Slopslap data (FR-AUTH-002). */
export function decideAccess(evidence: AccessEvidence): Permission {
  if (evidence.isOwner || evidence.hasDirectGrant || evidence.hasTeamGrant) {
    return evidence.effective;
  }
  return 'none';
}
