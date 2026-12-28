import { type PrismaService, readInstallation } from '@slopslap/backend';
import { fromNodeHeaders } from 'better-auth/node';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Auth } from '../auth/auth.js';
import type { Config } from '../config/config.js';
import type { AccessDenials } from './access-denials.js';

/** Everything below this path is only for operators. */
export const OPERATIONS_PATH = '/operations';

/** Whether this user set Slopslap up, or the list of operators has their GitHub account. */
export async function isOperator(
  prisma: PrismaService,
  { operatorGithubIds, setup }: Config,
  userId: string,
): Promise<boolean> {
  const chosen = setup && (await readInstallation(prisma))?.operatorGithubId;
  const githubIds = chosen ? [...operatorGithubIds, chosen] : operatorGithubIds;
  if (githubIds.length === 0) return false;
  const account = await prisma.account.findFirst({
    where: { userId, providerId: 'github', accountId: { in: githubIds } },
  });
  return account !== null;
}

/**
 * Let only operators through. Being an operator is separate from any repository
 * permission: neither one grants the other (FR-DASH-004).
 */
export function requireOperator(
  auth: Auth,
  prisma: PrismaService,
  config: Config,
  denials: AccessDenials,
): RequestHandler {
  async function mayPass(request: Request): Promise<boolean> {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (session && (await isOperator(prisma, config, session.user.id))) return true;
    await denials.record({ action: 'operate', actorId: session?.user.id });
    return false;
  }

  return (request: Request, response: Response, next: NextFunction) => {
    mayPass(request).then((allowed) => {
      if (allowed) return next();
      // The same reply as for an unknown path, so it does not reveal the page.
      response.status(404).json({ statusCode: 404, message: 'Not Found' });
    }, next);
  };
}
