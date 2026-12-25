import type { AppAccess } from '../github/github-app.js';

export type RemovalDecision = 'disconnect' | 'ignore' | 'retry';

/**
 * Decide what to do when a webhook reports that the App was removed from a repository (ADR 0009).
 * The webhook may be old, so this uses what GitHub says about the App's access right now.
 */
export function decideRemoval(accessNow: AppAccess): RemovalDecision {
  switch (accessNow) {
    case 'lost':
      return 'disconnect';
    case 'unknown':
      return 'retry';
    case 'available':
      return 'ignore';
  }
}
