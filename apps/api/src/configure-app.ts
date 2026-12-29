import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService, REVIEW_QUEUE } from '@slopslap/backend';
import { toNodeHandler } from 'better-auth/node';
import type { Queue } from 'bullmq';
import type { NextFunction, Request, Response } from 'express';
import { AUTH_PATH, type Auth } from './auth/auth.js';
import { AUTH } from './auth/auth.token.js';
import type { BaseConfig, Config } from './config/config.js';
import { CONFIG } from './config/config.module.js';
import { AccessDenials } from './operations/access-denials.js';
import { createQueueBoard, QUEUE_BOARD_PATH } from './operations/queue-board.js';
import { logRequests } from './operations/request-log.js';
import { OPERATIONS_PATH, requireOperator } from './operations/require-operator.js';
import { requireDashboardOrigin } from './origin-check.js';
import { WEBHOOK_PATH } from './webhooks/webhook.controller.js';

// Better Auth ships many more endpoints, including one that returns the user's GitHub token.
// Only these are reachable, so an upgrade cannot expose a new one.
const AUTH_ENDPOINTS = new Set(['/sign-in/social', '/callback/github', '/sign-out']);

/** The HTTP setup while no GitHub App is connected. */
export function configureSetup(app: INestApplication): void {
  const { webUrl } = app.get<BaseConfig>(CONFIG);
  app.use(logRequests([]));
  app.enableCors({ origin: webUrl, credentials: true });
  app.use(requireDashboardOrigin([webUrl], app.get(AccessDenials, { strict: false })));
}

// Shared by main.ts and the tests, so the tests exercise the real HTTP setup.
// Call it before the app starts: Better Auth must read the request body before NestJS parses it.
export function configureApp(app: INestApplication): void {
  const config = app.get<Config>(CONFIG);
  // First, so that it also sees the requests that the other steps reject.
  app.use(logRequests([AUTH_PATH, QUEUE_BOARD_PATH]));
  const origins = config.domain ? [config.webUrl, config.domain.webUrl] : [config.webUrl];
  // With one address, the answer is the same for everybody.
  app.enableCors({ origin: config.domain ? origins : config.webUrl, credentials: true });

  const prisma = app.get(PrismaService, { strict: false });
  const denials = app.get(AccessDenials, { strict: false });
  const handleAuth = toNodeHandler(app.get<Auth>(AUTH));
  app.use(AUTH_PATH, (request: Request, response: Response, next: NextFunction) => {
    if (!AUTH_ENDPOINTS.has(request.path)) return next();
    handleAuth(request, response)
      .then(async () => {
        // A successful sign-in has a user, so Better Auth reports it where it starts the session.
        const hasFailed = response.statusCode >= 400 || /[?&]error=/.test(String(response.getHeader('location')));
        if (request.path === '/callback/github' && hasFailed) await denials.record({ action: 'signIn' });
      })
      .catch(next);
  });

  // GitHub signs the exact bytes it sends, so keep them unparsed. 25 MB is the largest webhook it sends.
  const isWebhook = (request: { url?: string }) => request.url === WEBHOOK_PATH;
  (app as NestExpressApplication).useBodyParser('raw', { type: isWebhook, limit: '25mb', inflate: false });

  // GitHub proves itself with a signature instead of an origin.
  const checkOrigin = requireDashboardOrigin(origins, denials);
  app.use((request: Request, response: Response, next: NextFunction) =>
    isWebhook(request) ? next() : checkOrigin(request, response, next),
  );

  const isOperator = requireOperator(app.get<Auth>(AUTH), prisma, config, denials);
  const queue = app.get<Queue>(getQueueToken(REVIEW_QUEUE), { strict: false });
  app.use(OPERATIONS_PATH, isOperator);
  app.use(QUEUE_BOARD_PATH, createQueueBoard(queue));
}
