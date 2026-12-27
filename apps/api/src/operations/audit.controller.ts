import { Controller, Get, Header, Query } from '@nestjs/common';
import { PrismaService } from '@slopslap/backend';
import { OPERATIONS_PATH } from './require-operator.js';

const PAGE_SIZE = 50;

/** Shows operators the security events (NFR-SEC-008). configureApp lets only operators reach it. */
@Controller(`${OPERATIONS_PATH}/audit`)
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  /** The latest first. Pass the ID of the last event to get older ones. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Query('after') after: unknown) {
    const last = typeof after === 'string' ? await this.prisma.auditEvent.findUnique({ where: { id: after } }) : null;
    if (after !== undefined && !last) return { events: [], hasMore: false };
    const events = await this.prisma.auditEvent.findMany({
      ...(last && { cursor: { id: last.id }, skip: 1 }),
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: PAGE_SIZE + 1,
    });
    return { events: events.slice(0, PAGE_SIZE), hasMore: events.length > PAGE_SIZE };
  }
}
