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

type TraceStep = Prisma.ReviewGetPayload<{ select: typeof TRACE }>['trace'][number];

const MAX_FAILURES = 20;

/** Shows operators what happened to a review (NFR-OBS-001). configureApp lets only operators reach this path. */
@Controller(`${OPERATIONS_PATH}/reviews`)
export class TraceController {
  constructor(private readonly prisma: PrismaService) {}

  /** Find the reviews that an HTTP request led to. Without one, list the last reviews in which a step failed. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async find(@Query('requestId') requestId: unknown) {
    if (requestId === undefined) return { reviews: await this.listFailures() };
    if (typeof requestId !== 'string' || !requestId) throw new BadRequestException('requestId must have a value.');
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

  private async listFailures() {
    const failures = await this.prisma.traceEvent.findMany({
      where: { outcome: 'failed' },
      orderBy: { finishedAt: 'desc' },
      distinct: ['reviewId'],
      take: MAX_FAILURES,
      select: { reviewId: true },
    });
    const reviews = await this.prisma.review.findMany({
      where: { id: { in: failures.map(({ reviewId }) => reviewId) } },
      select: { ...TRACE, trace: { ...TRACE.trace, where: { outcome: 'failed' }, orderBy: { finishedAt: 'desc' } } },
    });
    return reviews
      .map(({ trace, ...review }) => ({ ...review, failure: findCause(trace)! }))
      .sort((a, b) => b.failure.finishedAt.getTime() - a.failure.finishedAt.getTime());
  }
}

/** The last failure, latest first. If an attempt failed because of a step, the step says more. */
function findCause([last, ...earlier]: TraceStep[]): TraceStep | undefined {
  if (last?.operation !== 'attempt' || last.category === 'interrupted') return last;
  return earlier.find(({ attempt }) => attempt === last.attempt) ?? last;
}

function present({ trace, ...review }: Prisma.ReviewGetPayload<{ select: typeof TRACE }>) {
  const steps = trace.map((step) => ({ ...step, durationMs: step.finishedAt.getTime() - step.startedAt.getTime() }));
  return { ...review, steps };
}
