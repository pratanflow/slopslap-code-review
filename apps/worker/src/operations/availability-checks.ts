import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type AvailabilityCheck, CONFIG, describeError, PrismaService } from '@slopslap/backend';
import type { WorkerConfig } from '../config/config.js';

const MINUTE_MS = 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
/** How many checks to keep while the database is unavailable. */
const MAX_UNSAVED = 24 * 60;

/**
 * Checks once a minute that users can reach the dashboard and request reviews (NFR-REL-004). The worker does it, so
 * that it also notices when the API is down. If several workers run, the first check of a minute counts.
 */
@Injectable()
export class AvailabilityChecks implements OnApplicationShutdown {
  private readonly logger = new Logger(AvailabilityChecks.name);
  private unsaved: AvailabilityCheck[] = [];
  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONFIG) private readonly config: WorkerConfig,
  ) {}

  start(): void {
    if (this.config.apiUrl === null) return;
    // One second into each minute, so that none is skipped if the timer is slightly off.
    const delay = MINUTE_MS - (Date.now() % MINUTE_MS) + 1000;
    this.timer = setTimeout(() => void this.loop(), delay);
  }

  onApplicationShutdown(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  async run(now: Date): Promise<void> {
    const minute = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    const [page, ready] = await Promise.all([this.ask(this.config.webCheckUrl), this.ask(`${this.config.apiUrl}/health/ready`)]);
    const { dashboard, reviews } = parseReady(ready?.body);
    const check = { minute, dashboard: page?.ok === true && dashboard, reviews };
    if (!check.dashboard || !check.reviews) {
      this.logger.error({ operation: 'check availability', outcome: 'failed', dashboard: check.dashboard, reviews });
    }
    // A failure often includes the database. Keep the check until it can be saved.
    this.unsaved = [...this.unsaved, check].slice(-MAX_UNSAVED);
    await this.prisma.availabilityCheck.createMany({ data: this.unsaved, skipDuplicates: true });
    this.unsaved = [];
  }

  private async ask(url: string): Promise<{ ok: boolean; body: string } | null> {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      return { ok: response.ok, body: await response.text() };
    } catch {
      return null;
    }
  }

  private async loop(): Promise<void> {
    try {
      await this.run(new Date());
    } catch (error) {
      this.logger.warn({ operation: 'save availability', outcome: 'failed', ...describeError(error) });
    }
    if (!this.isStopped) this.start();
  }
}

/** Without a proper answer, for example from a proxy, nothing works. */
function parseReady(body = ''): { dashboard: boolean; reviews: boolean } {
  try {
    const ready = JSON.parse(body);
    return { dashboard: ready?.dashboard === true, reviews: ready?.reviews === true };
  } catch {
    return { dashboard: false, reviews: false };
  }
}
