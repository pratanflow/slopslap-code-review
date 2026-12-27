import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { describeError, PrismaService } from '@slopslap/backend';

/** Anyone can ask, so the database answers only this often. */
const MAX_AGE_MS = 10 * 1000;

export interface Ready {
  /** Users can sign in and read their reviews. */
  dashboard: boolean;
  /** A review request can be accepted. */
  reviews: boolean;
}

class RollbackError extends Error {}

/** Tries what users depend on (NFR-REL-004). */
@Injectable()
export class Readiness {
  private readonly logger = new Logger(Readiness.name);
  private last: { at: number; ready: Promise<Ready> } | undefined;

  constructor(private readonly prisma: PrismaService) {}

  check(): Promise<Ready> {
    const now = Date.now();
    if (!this.last || now - this.last.at >= MAX_AGE_MS) this.last = { at: now, ready: this.tryBoth() };
    return this.last.ready;
  }

  private async tryBoth(): Promise<Ready> {
    const [dashboard, reviews] = await Promise.all([
      this.works('read the dashboard', () => this.read()),
      this.works('accept a review', () => this.request()),
    ]);
    return { dashboard, reviews };
  }

  /** What every page of the dashboard needs: a session, and reviews with their repositories. */
  private async read(): Promise<void> {
    await this.prisma.session.findFirst({ include: { user: true } });
    await this.prisma.review.findFirst({ include: { pullRequest: { include: { repository: true } } } });
  }

  /** Save a review request like a real one, and undo it. Nobody else can see it. */
  private async request(): Promise<void> {
    const undone = this.prisma.$transaction(async (tx) => {
      const name = `check-${randomUUID()}`;
      const repository = { create: { githubId: name, installationId: name, owner: name, name } };
      const pullRequest = { create: { number: 1, repository } };
      await tx.review.create({ data: { pullRequest, headSha: name, outboxEntry: { create: {} } } });
      throw new RollbackError();
    });
    await undone.catch((error) => {
      if (!(error instanceof RollbackError)) throw error;
    });
  }

  private async works(operation: string, attempt: () => Promise<void>): Promise<boolean> {
    try {
      await attempt();
      return true;
    } catch (error) {
      this.logger.error({ operation, outcome: 'failed', ...describeError(error) });
      return false;
    }
  }
}
