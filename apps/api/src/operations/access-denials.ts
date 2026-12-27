import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { DatabaseModule, PrismaService, recordSecurityEvent, type SecurityEvent } from '@slopslap/backend';

const MINUTE_MS = 60 * 1000;
/** Anyone can cause denials, so they must not be able to fill the database. */
const MAX_PER_MINUTE = 100;

/** Records requests that were refused (NFR-SEC-008). */
@Injectable()
export class AccessDenials {
  private readonly logger = new Logger(AccessDenials.name);
  private minute = 0;
  private count = 0;

  constructor(private readonly prisma: PrismaService) {}

  async record(event: Omit<SecurityEvent, 'outcome'>): Promise<void> {
    const minute = Math.floor(Date.now() / MINUTE_MS);
    if (minute !== this.minute) {
      this.minute = minute;
      this.count = 0;
    }
    this.count++;
    if (this.count <= MAX_PER_MINUTE) return recordSecurityEvent(this.prisma, { ...event, outcome: 'denied' });
    if (this.count === MAX_PER_MINUTE + 1) {
      this.logger.error({ operation: 'save security event', outcome: 'failed', category: 'too-many-denials' });
    }
  }
}

/** Global, because the guards that need it run in every module. */
@Global()
@Module({ imports: [DatabaseModule], providers: [AccessDenials], exports: [AccessDenials] })
export class AccessDenialModule {}
