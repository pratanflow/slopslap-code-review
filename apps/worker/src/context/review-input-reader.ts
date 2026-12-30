import { Injectable } from '@nestjs/common';
import { GitHubApp, type RepositoryIdentity } from '@slopslap/backend';
import { describeChange } from './change.js';
import { lintChange } from './lint.js';
import { collectInput, type ReviewInput } from './review-input.js';

/** Reads the code that a review needs from GitHub (ADR 0015). */
@Injectable()
export class ReviewInputReader {
  constructor(private readonly github: GitHubApp) {}

  /** Read only the given revision, even if a newer one was pushed in the meantime. */
  async read(
    repository: RepositoryIdentity,
    baseSha: string,
    headSha: string,
    signal: AbortSignal,
  ): Promise<ReviewInput> {
    const [comparison, revision] = await Promise.all([
      this.github.compare(repository, baseSha, headSha),
      this.github.listFiles(repository, headSha),
    ]);
    if (!comparison || !revision) throw new Error('The revision no longer exists.');
    const input = await collectInput(describeChange(comparison), revision, signal);
    input.notes.push(...(await lintChange(input, signal)));
    return input;
  }
}
