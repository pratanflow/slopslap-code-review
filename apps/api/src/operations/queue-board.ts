import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { PrismaService } from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { Queue } from 'bullmq';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Auth } from '../auth/auth.js';

export const QUEUE_BOARD_PATH = '/operations/queues';

/** Show queue activity (ADR 0008). It is read-only: changing jobs in Redis would bypass PostgreSQL. */
export function createQueueBoard(queue: Queue): RequestHandler {
  const serverAdapter = new ExpressAdapter().setBasePath(QUEUE_BOARD_PATH);
  createBullBoard({
    queues: [new BullMQAdapter(queue, { readOnlyMode: true })],
    serverAdapter,
    options: { uiConfig: { boardTitle: 'Slopslap queues', hideRedisDetails: false } },
  });
  return serverAdapter.getRouter();
}

/**
 * Let only the listed GitHub users through. Being an operator is separate from any repository
 * permission: neither one grants the other (FR-DASH-004).
 */
export function requireOperator(auth: Auth, prisma: PrismaService, githubIds: string[]): RequestHandler {
  async function isOperator(request: Request): Promise<boolean> {
    if (githubIds.length === 0) return false;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (!session) return false;
    const account = await prisma.account.findFirst({
      where: { userId: session.user.id, providerId: 'github', accountId: { in: githubIds } },
    });
    return account !== null;
  }

  return (request: Request, response: Response, next: NextFunction) => {
    isOperator(request).then((allowed) => {
      if (allowed) return next();
      // The same reply as for an unknown path, so it does not reveal the page.
      response.status(404).json({ statusCode: 404, message: 'Not Found' });
    }, next);
  };
}
