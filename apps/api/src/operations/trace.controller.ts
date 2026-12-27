import { BadRequestException, Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import { type Prisma, PrismaService } from '@slopslap/backend';
import { OPERATIONS_PATH } from './require-operator.js';

/** Enough to follow a review, and nothing about its repository or its result (FR-DASH-004). */
const TRACE = {
  id: true,
  requestId: true,
  status: true,
  attempts: true,
  createdAt: true,
  finishedAt: true,
  trace: {
    orderBy: [{ startedAt: 'asc' }, { finishedAt: 'asc' }],
    select: { attempt: true, operation: true, outcome: true, category: true, startedAt: true, finishedAt: true },
  },
} satisfies Prisma.ReviewSelect;

/** Shows operators what happened to a review (NFR-OBS-001). configureApp lets only operators reach this path. */
@Controller(`${OPERATIONS_PATH}/reviews`)
export class TraceController {
  constructor(private readonly prisma: PrismaService) {}

  /** Find the reviews that an HTTP request led to. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async find(@Query('requestId') requestId: unknown) {
    if (typeof requestId !== 'string' || !requestId) throw new BadRequestException('requestId is required.');
    const where = { requestId };
    const reviews = await this.prisma.review.findMany({ where, orderBy: { createdAt: 'asc' }, select: TRACE });
    return { reviews: reviews.map(present) };
  }

  @Get(':reviewId')
  @Header('Cache-Control', 'no-store')
  async show(@Param('reviewId') id: string) {
    const review = await this.prisma.review.findUnique({ where: { id }, select: TRACE });
    if (!review) throw new NotFoundException();
    return present(review);
  }
}

function present({ trace, ...review }: Prisma.ReviewGetPayload<{ select: typeof TRACE }>) {
  const steps = trace.map((step) => ({ ...step, durationMs: step.finishedAt.getTime() - step.startedAt.getTime() }));
  return { ...review, steps };
}
