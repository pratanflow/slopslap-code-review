import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import type { Queue } from 'bullmq';
import type { RequestHandler } from 'express';
import { OPERATIONS_PATH } from './require-operator.js';

export const QUEUE_BOARD_PATH = `${OPERATIONS_PATH}/queues`;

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
