import type { INestApplication } from '@nestjs/common';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request, Response } from 'express';
import { AUTH_PATH, type Auth } from './auth/auth.js';
import { AUTH } from './auth/auth.token.js';
import type { Config } from './config/config.js';
import { CONFIG } from './config/config.module.js';
import { requireDashboardOrigin } from './origin-check.js';

// Better Auth ships many more endpoints, including one that returns the user's GitHub token.
// Only these are reachable, so an upgrade cannot expose a new one.
const AUTH_ENDPOINTS = new Set(['/sign-in/social', '/callback/github', '/sign-out']);

// Shared by main.ts and the tests, so the tests exercise the real HTTP setup.
// Call it before the app starts: Better Auth must read the request body before NestJS parses it.
export function configureApp(app: INestApplication): void {
  const config = app.get<Config>(CONFIG);
  app.enableCors({ origin: config.webUrl, credentials: true });

  const handleAuth = toNodeHandler(app.get<Auth>(AUTH));
  app.use(AUTH_PATH, (request: Request, response: Response, next: NextFunction) => {
    if (!AUTH_ENDPOINTS.has(request.path)) return next();
    handleAuth(request, response).catch(next);
  });
  app.use(requireDashboardOrigin(config.webUrl));
}
