import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { describeError, PrismaService, saveSecurityEvent } from '@slopslap/backend';
import { RECOVERY_WINDOW_MS } from './recovery-window.js';

const INTERVAL_MS = 10 * 60 * 1000;

/**
 * Deletes the data of repositories that stayed disconnected for the whole recovery window (FR-REPO-004).
 * Several API processes can safely run it at once.
 */
@Injectable()
export class ExpiredRepositories implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ExpiredRepositories.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // Do not wait for the first run: the API must start even while the database is unavailable.
    void this.run();
    this.timer = setInterval(() => void this.run(), INTERVAL_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  /** Delete every repository whose recovery window is over, and return how many there were. */
  async deleteExpired(now: Date): Promise<number> {
    const deadline = new Date(now.getTime() - RECOVERY_WINDOW_MS).toISOString();
    return this.prisma.$transaction(async (tx) => {
      // One statement checks and deletes, so a repository restored at the last moment is kept.
      const deleted = await tx.$queryRaw<{ id: string }[]>`
        DELETE FROM "Repository" WHERE "disconnectedAt" <= ${deadline}::timestamp RETURNING id`;
      for (const { id } of deleted) {
        await saveSecurityEvent(tx, { action: 'delete', outcome: 'succeeded', repositoryId: id });
      }
      return deleted.length;
    });
  }

  private async run(): Promise<void> {
    try {
      const count = await this.deleteExpired(new Date());
      if (count > 0) this.logger.log(`Deleted the data of ${count} expired repositories.`);
    } catch (error) {
      // The next run tries again.
      this.logger.warn({ operation: 'delete expired repositories', outcome: 'failed', ...describeError(error) });
    }
  }
}
