import type { NextFunction, Request, Response } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Reject state changes that a browser sends from any site but the dashboard (NFR-SEC-001). */
export function requireDashboardOrigin(webUrl: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(request.method) || request.headers.origin === webUrl) return next();
    response.status(403).json({ statusCode: 403, message: 'Forbidden' });
  };
}
