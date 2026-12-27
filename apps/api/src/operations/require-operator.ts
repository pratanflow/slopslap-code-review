import { PrismaService } from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Auth } from '../auth/auth.js';

/** Everything below this path is only for operators. */
export const OPERATIONS_PATH = '/operations';

/** Whether the list of operators has the GitHub account of this user. */
export async function isOperator(prisma: PrismaService, githubIds: string[], userId: string): Promise<boolean> {
  if (githubIds.length === 0) return false;
  const account = await prisma.account.findFirst({
    where: { userId, providerId: 'github', accountId: { in: githubIds } },
  });
  return account !== null;
}

/**
 * Let only the listed GitHub users through. Being an operator is separate from any repository
 * permission: neither one grants the other (FR-DASH-004).
 */
export function requireOperator(auth: Auth, prisma: PrismaService, githubIds: string[]): RequestHandler {
  async function mayPass(request: Request): Promise<boolean> {
    if (githubIds.length === 0) return false;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    return session !== null && isOperator(prisma, githubIds, session.user.id);
  }

  return (request: Request, response: Response, next: NextFunction) => {
    mayPass(request).then((allowed) => {
      if (allowed) return next();
      // The same reply as for an unknown path, so it does not reveal the page.
      response.status(404).json({ statusCode: 404, message: 'Not Found' });
    }, next);
  };
}
