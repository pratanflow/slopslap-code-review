import type { ConnectedRepository, RepositoryName } from './repositories';
import { RequestError, send } from './request';

export interface TokenUsage {
  repository: RepositoryName & { id: string };
  inputTokens: number;
  outputTokens: number;
  /** Some requests did not report their tokens. */
  isIncomplete: boolean;
}

export interface Overview {
  repositories: ConnectedRepository[];
  reviews: { completed: number; partial: number; failed: number; cancelled: number };
  /** Between 0 and 1. Null means that there is nothing to measure, here and below. */
  completionRate: number | null;
  averageDurationMs: number | null;
  activeDefects: { critical: number; high: number; medium: number; low: number };
  /** The share of correct findings among those on which the ratings agree. */
  acceptanceRate: number | null;
  feedback: {
    /** These count findings. */
    published: number;
    rated: number;
    accepted: number;
    rejected: number;
    disputed: number;
    /** These count ratings. */
    correct: number;
    incorrect: number;
    unsure: number;
  };
  /** Only the repositories that the user administers. */
  tokenUsage: TokenUsage[];
  /** GitHub could not confirm access to some repositories, so the API left them out. */
  incomplete: boolean;
}

export async function fetchOverview(apiUrl: string): Promise<Overview> {
  const response = await send(`${apiUrl}/overview`, {});
  if (!response.ok) throw new RequestError('Slopslap could not load the overview.');
  return response.json();
}

/** Rounds down, so 99.96% does not look like a perfect result. */
export function describeRate(rate: number): string {
  // Correct tiny errors of binary numbers first, such as 0.29 * 1000 = 289.99999999999994.
  return `${Math.floor(Number((rate * 1000).toFixed(6))) / 10}%`;
}
