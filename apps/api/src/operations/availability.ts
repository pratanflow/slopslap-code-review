import { Injectable } from '@nestjs/common';
import { PrismaService } from '@slopslap/backend';

const MINUTE_MS = 60 * 1000;
/** The share of a month in which Slopslap may be unavailable (NFR-REL-004). */
const ALLOWED_SHARE = 0.005;

export interface MonthAvailability {
  /** When the measurement of this month began, or null if there is none. */
  since: Date | null;
  /** In minutes. */
  available: number;
  unavailable: number;
  /** Nobody checked, for example because the worker did not run. That says nothing about the availability. */
  unobserved: number;
  /** Null if it depends on the minutes that nobody checked. */
  isOnTarget: boolean | null;
}

@Injectable()
export class Availability {
  constructor(private readonly prisma: PrismaService) {}

  /** Measure the current month (UTC) up to the last full minute, starting with the first check ever. */
  async measure(now: Date): Promise<MonthAvailability> {
    const end = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));
    const first = await this.prisma.availabilityCheck.findFirst({ orderBy: { minute: 'asc' } });
    const since = first && first.minute > month ? first.minute : month;
    if (!first || since >= end) {
      return { since: null, available: 0, unavailable: 0, unobserved: 0, isOnTarget: null };
    }
    const minute = { gte: since, lt: end };
    const [observed, available] = await Promise.all([
      this.prisma.availabilityCheck.count({ where: { minute } }),
      this.prisma.availabilityCheck.count({ where: { minute, dashboard: true, reviews: true } }),
    ]);
    const total = (end.getTime() - since.getTime()) / MINUTE_MS;
    const unavailable = observed - available;
    const unobserved = total - observed;
    return { since, available, unavailable, unobserved, isOnTarget: compare(unavailable, unobserved, total) };
  }
}

export function compare(unavailable: number, unobserved: number, total: number): boolean | null {
  if (unavailable > total * ALLOWED_SHARE) return false;
  return unavailable + unobserved <= total * ALLOWED_SHARE ? true : null;
}
