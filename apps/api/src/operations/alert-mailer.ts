import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '@slopslap/backend';
import { Resend } from 'resend';
import type { AlertEmail, Config } from '../config/config.js';
import { CONFIG } from '../config/config.module.js';
import { type Email, writeAlertEmail, writeTestEmail } from './alert-email.js';
import { LOOK_BACK_MS } from './alerts.js';

/** During an outage, many reviews can fail. Their alerts arrive together. */
const PAUSE_MS = 15 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;
/** Any fixed number. It lets one API process at a time send emails. */
const LOCK = 7306;

/** Resend did not accept an email. Its message can repeat an address, so only its name is kept. */
export class MailError extends Error {
  constructor(readonly reason: string) {
    super('The email could not be sent.');
  }
}

/** Sends alerts to the operators with Resend. */
@Injectable()
export class AlertMailer {
  private readonly settings: AlertEmail | null;
  private readonly resend: Resend | null;
  private readonly webUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONFIG) { alertEmail, webUrl, domain }: Config,
  ) {
    this.settings = alertEmail;
    this.resend = alertEmail && new Resend(alertEmail.resendApiKey);
    this.webUrl = domain?.webUrl ?? webUrl;
  }

  get isEnabled(): boolean {
    return this.settings !== null;
  }

  /** Email the alerts that nobody was told about. If that fails, they stay for the next call. */
  async sendNew(now: Date): Promise<void> {
    if (!this.isEnabled) return;
    await this.prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<{ isFree: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK}) AS "isFree"`;
        if (!lock?.isFree) return;
        const recent = await tx.alert.findFirst({
          where: { emailedAt: { gt: new Date(now.getTime() - PAUSE_MS) } },
        });
        if (recent) return;
        // Without older ones, which would arrive when somebody sets up the emails later.
        const alerts = await tx.alert.findMany({
          where: { emailedAt: null, createdAt: { gte: new Date(now.getTime() - LOOK_BACK_MS) } },
          orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        });
        if (alerts.length === 0) return;
        const email = writeAlertEmail(alerts, this.webUrl);
        // If the API stops before it saves the time, the same key keeps Resend from sending the email again.
        const key = createHash('sha256').update(JSON.stringify([email, this.settings?.from, this.settings?.to]));
        await this.send(email, key.digest('hex'));
        await tx.alert.updateMany({ where: { id: { in: alerts.map(({ id }) => id) } }, data: { emailedAt: now } });
      },
      { timeout: 2 * TIMEOUT_MS },
    );
  }

  /** Let an operator check that the emails arrive. */
  async sendTest(): Promise<void> {
    await this.send(writeTestEmail(this.webUrl), randomUUID());
  }

  private async send(email: Email, idempotencyKey: string): Promise<void> {
    if (!this.resend || !this.settings) throw new MailError('not_configured');
    const { from, to } = this.settings;
    // The SDK has no time limit of its own.
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new MailError('timeout')), TIMEOUT_MS);
    });
    try {
      const { error } = await Promise.race([
        this.resend.emails.send({ from, to, ...email }, { idempotencyKey }),
        timeout,
      ]);
      if (error) throw new MailError(error.name);
    } finally {
      clearTimeout(timer);
    }
  }
}
