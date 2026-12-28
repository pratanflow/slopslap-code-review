import { Injectable } from '@nestjs/common';
import {
  cancelReviews,
  currentContext,
  GitHubApp,
  type Prisma,
  PrismaService,
  type PullRequest,
  type Repository,
} from '@slopslap/backend';
import { decideSchedule, type ScheduleDecision } from './decide-schedule.js';

/** The fields used from GitHub's "pull_request" event. */
export interface PullRequestPayload {
  action?: string;
  number?: number;
  repository?: { id: number };
}

/** Another event changed the pull request after this one was compared with GitHub. */
export class ScheduleConflictError extends Error {}

export interface ScheduleChange {
  pullRequest: PullRequest;
  decision: Exclude<ScheduleDecision, { action: 'keep' }>;
}

/** The actions that can change when a pull request is reviewed. */
const TRIGGERS: Record<string, 'ready' | 'push'> = {
  opened: 'ready',
  reopened: 'ready',
  ready_for_review: 'ready',
  synchronize: 'push',
  // These two normally cancel. If the event is old and the pull request is ready again, wait as for a push.
  closed: 'push',
  converted_to_draft: 'push',
};

/** Keeps the time of the next automatic review of each pull request (FR-PR-001, FR-PR-002). */
@Injectable()
export class ReviewSchedule {
  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GitHubApp,
  ) {}

  /** Compare an event with GitHub and return the change it requires, or null if there is none. */
  async prepare(payload: PullRequestPayload, receivedAt: Date): Promise<ScheduleChange | null> {
    const { action = '', number, repository: reported } = payload;
    const trigger = TRIGGERS[action];
    if (!trigger || !number || !reported) return null;
    const repository = await this.prisma.repository.findFirst({
      where: { githubId: String(reported.id), disconnectedAt: null },
    });
    return repository && this.compare(repository, number, trigger, receivedAt);
  }

  /** Compare a pull request with GitHub and return the change it requires, or null if there is none. */
  async compare(
    repository: Repository,
    number: number,
    trigger: 'ready' | 'push',
    noticedAt: Date,
  ): Promise<ScheduleChange | null> {
    // Read the row before asking GitHub. If the row changes in between, the answer may be outdated.
    const pullRequest = await this.findOrCreate(repository.id, number);
    // Events can arrive late or out of order, so use the current state instead of the event's.
    const current = await this.github.readPullRequest(repository, number);
    const decision = decideSchedule(pullRequest.scheduledSha, current, trigger, noticedAt);
    return decision.action === 'keep' ? null : { pullRequest, decision };
  }

  /** Save a change, or throw ScheduleConflictError if the pull request changed after prepare(). */
  async apply(tx: Prisma.TransactionClient, { pullRequest, decision }: ScheduleChange): Promise<void> {
    const { id, version, reviewDueAt } = pullRequest;
    const isScheduled = decision.action === 'schedule';
    // Stop the reviews that this change makes obsolete, even if one is already running (FR-PR-003).
    const cancelled = await cancelReviews(tx, {
      pullRequestId: id,
      ...(isScheduled && { headSha: { not: decision.headSha } }),
    });
    // Nothing was waiting or running. Remember the revision that was already reviewed.
    if (!isScheduled && !reviewDueAt && cancelled === 0) return;

    const { count } = await tx.pullRequest.updateMany({
      where: { id, version },
      data: {
        scheduledSha: isScheduled ? decision.headSha : null,
        reviewDueAt: isScheduled ? decision.dueAt : null,
        requestId: isScheduled ? currentContext().requestId ?? null : null,
        triggeredAt: isScheduled ? new Date() : null,
        version: { increment: 1 },
      },
    });
    if (count === 0) throw new ScheduleConflictError();
  }

  /** Return the row of a pull request. Requests that create it at the same time all get the same one. */
  async findOrCreate(repositoryId: string, number: number): Promise<PullRequest> {
    await this.prisma.pullRequest.createMany({ data: { repositoryId, number }, skipDuplicates: true });
    return this.prisma.pullRequest.findUniqueOrThrow({
      where: { repositoryId_number: { repositoryId, number } },
    });
  }
}
