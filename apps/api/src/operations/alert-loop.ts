import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { describeError } from '@slopslap/backend';
import { AlertMailer, MailError } from './alert-mailer.js';
import { Alerts } from './alerts.js';

const INTERVAL_MS = 60 * 1000;

/** Finds new alerts and emails them, once a minute. */
@Injectable()
export class AlertLoop implements OnApplicationShutdown {
  private readonly logger = new Logger(AlertLoop.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly alerts: Alerts,
    private readonly mailer: AlertMailer,
  ) {}

  /** Not at once: after a break, the API first records which workers stopped. */
  start(): void {
    this.timer = setInterval(() => void this.run(new Date()), INTERVAL_MS);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }

  async run(now: Date): Promise<void> {
    await this.attempt('find alerts', () => this.alerts.find(now));
    // Also if the search failed, because older alerts may wait.
    await this.attempt('email alerts', () => this.mailer.sendNew(now));
  }

  private async attempt(operation: string, step: () => Promise<unknown>): Promise<void> {
    try {
      await step();
    } catch (error) {
      // The next run tries again.
      const reason = error instanceof MailError ? { category: error.reason } : describeError(error);
      this.logger.error({ operation, outcome: 'failed', ...reason });
    }
  }
}
