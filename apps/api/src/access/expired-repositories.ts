import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { RECOVERY_WINDOW_MS } from './recovery-window.js';

const INTERVAL_MS = 10 * 60 * 1000;

/**
 * Deletes the data of repositories that stayed disconnected for the whole recovery window (FR-REPO-004).
 * Runs in the API until the worker gets database access in M04. Several copies can safely run at once.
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
    // One statement checks and deletes, so a repository restored at the last moment is kept.
    const { count } = await this.prisma.repository.deleteMany({
      where: { disconnectedAt: { lte: new Date(now.getTime() - RECOVERY_WINDOW_MS) } },
    });
    return count;
  }

  private async run(): Promise<void> {
    try {
      const count = await this.deleteExpired(new Date());
      if (count > 0) this.logger.log(`Deleted the data of ${count} expired repositories.`);
    } catch {
      // The next run tries again. Leave out the error, which can contain connection details.
      this.logger.warn('Could not delete expired repositories.');
    }
  }
}
