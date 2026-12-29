import type { NextFunction, Request, Response } from 'express';
import type { AccessDenials } from './operations/access-denials.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Reject state changes that a browser sends from any site but the dashboard (NFR-SEC-001). */
export function requireDashboardOrigin(origins: string[], denials: AccessDenials) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(request.method) || origins.includes(request.headers.origin ?? '')) return next();
    void denials.record({ action: 'access' });
    response.status(403).json({ statusCode: 403, message: 'Forbidden' });
  };
}
