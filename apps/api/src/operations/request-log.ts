import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { inContext } from '@slopslap/backend';
import type { NextFunction, Request, Response } from 'express';

/** GitHub shows this header next to each webhook, which leads an operator from there to the log. */
const REQUEST_ID_HEADER = 'X-Request-Id';

const logger = new Logger('Request');

/**
 * Give each request an ID that everything it causes shares, and log how it ended (NFR-OBS-001). The prefixes are
 * paths that NestJS does not handle. The log never has the real path, which can hold a sign-in code or any text.
 */
export function logRequests(prefixes: string[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    // Never take an ID from the client, who could then mix up the events of others.
    const requestId = randomUUID();
    const start = performance.now();
    response.setHeader(REQUEST_ID_HEADER, requestId);
    response.once('close', () => {
      const route = nameRoute(request, prefixes);
      const { statusCode: status, writableFinished: isAnswered } = response;
      // The probes would hide everything else.
      if (route === '/health' && status === 200) return;
      const event = {
        operation: `${request.method} ${route}`,
        outcome: !isAnswered ? 'cancelled' : status >= 500 ? 'failed' : status >= 400 ? 'rejected' : 'succeeded',
        status,
        durationMs: Math.round(performance.now() - start),
      };
      inContext({ requestId }, () => (status >= 500 ? logger.warn(event) : logger.log(event)));
    });
    inContext({ requestId }, next);
  };
}

function nameRoute({ route, originalUrl }: Request, prefixes: string[]): string {
  if (typeof route?.path === 'string') return route.path;
  return prefixes.find((prefix) => originalUrl.startsWith(prefix)) ?? 'unknown path';
}
