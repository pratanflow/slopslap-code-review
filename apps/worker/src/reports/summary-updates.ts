import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { categorize, describeError, GitHubRejectedError, GitHubUnavailableError, PrismaService } from '@slopslap/backend';
import { SummaryPublisher } from './summary-publisher.js';

const INTERVAL_MS = 1000;
const BATCH_SIZE = 20;
/** Long enough to write a summary. After that, another worker tries, in case this one stopped. */
const CLAIM_MS = 60 * 1000;
const UNAVAILABLE_DELAY_MS = 5 * 60 * 1000;

/**
 * Writes summaries again after a dismissal, so that GitHub shows the same counts as the dashboard (FR-DASH-002). The
 * database holds the work, so an outage only delays it. Several workers can safely run this.
 */
@Injectable()
export class SummaryUpdates implements OnApplicationShutdown {
  private readonly logger = new Logger(SummaryUpdates.name);
  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly summaries: SummaryPublisher,
  ) {}

  start(): void {
    void this.loop();
  }

  onApplicationShutdown(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  async run(now: Date): Promise<void> {
    const due = await this.prisma.pullRequest.findMany({
      where: { summaryDueAt: { lte: now }, repository: { disconnectedAt: null } },
      orderBy: { summaryDueAt: 'asc' },
      take: BATCH_SIZE,
      select: { id: true, summaryDueAt: true },
    });
    await Promise.all(due.map(({ id, summaryDueAt }) => this.update(id, summaryDueAt, now)));
  }

  private async update(id: string, dueAt: Date | null, now: Date): Promise<void> {
    const claimedUntil = new Date(now.getTime() + CLAIM_MS);
    // Only one worker can replace this time. A dismissal in the meantime sets another one, which stays.
    const reschedule = (from: Date | null, to: Date | null) =>
      this.prisma.pullRequest.updateMany({ where: { id, summaryDueAt: from }, data: { summaryDueAt: to } });
    if ((await reschedule(dueAt, claimedUntil)).count === 0) return;
    try {
      if (await this.summaries.refresh(id)) await reschedule(claimedUntil, null);
    } catch (error) {
      const event = { operation: 'update summary', outcome: 'failed', category: categorize(error), pullRequestId: id };
      this.logger.warn({ ...event, ...describeError(error) });
      if (error instanceof GitHubRejectedError) await reschedule(claimedUntil, null);
      if (error instanceof GitHubUnavailableError) {
        const delay = Math.max(UNAVAILABLE_DELAY_MS, error.retryAfterMs);
        await reschedule(claimedUntil, new Date(now.getTime() + delay));
      }
    }
  }

  private async loop(): Promise<void> {
    try {
      await this.run(new Date());
    } catch (error) {
      this.logger.warn({ operation: 'find outdated summaries', outcome: 'failed', ...describeError(error) });
    }
    if (!this.isStopped) this.timer = setTimeout(() => void this.loop(), INTERVAL_MS);
  }
}
