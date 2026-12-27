import { Logger } from '@nestjs/common';
import { describeError, type PrismaClient, recordSecurityEvent } from '@slopslap/backend';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { Config } from '../config/config.js';

export const AUTH_PATH = '/api/auth';

const logger = new Logger('Auth');

export type Auth = ReturnType<typeof createAuth>;

export function createAuth(config: Config, prisma: PrismaClient) {
  return betterAuth({
    baseURL: config.apiUrl,
    basePath: AUTH_PATH,
    secret: config.authSecret,
    trustedOrigins: [config.webUrl],
    database: prismaAdapter(prisma, { provider: 'postgresql', transaction: true }),
    socialProviders: {
      github: { clientId: config.githubClientId, clientSecret: config.githubClientSecret },
    },
    account: {
      encryptOAuthTokens: true,
      // GitHub accounts are separate identities, even when they share an email address.
      accountLinking: { enabled: false },
    },
    databaseHooks: {
      session: {
        create: {
          after: ({ userId }) => recordSecurityEvent(prisma, { action: 'signIn', outcome: 'succeeded', actorId: userId }),
        },
      },
    },
    session: {
      // Read every session from the database, so sign-out takes effect on the next request.
      cookieCache: { enabled: false },
      // End a session at a fixed time after sign-in, 7 days by default.
      disableSessionRefresh: true,
    },
    // Better Auth skips origin checks when NODE_ENV is "test". Keep them on everywhere.
    advanced: { disableOriginCheck: false, disableCSRFCheck: false },
    // It would otherwise print raw errors, which can hold an email address or a token.
    logger: {
      log: (_level, _message, ...details) =>
        logger.warn({ operation: 'sign-in', outcome: 'failed', ...describeError(details.find((one) => one instanceof Error)) }),
    },
    // Send a failed sign-in back to the dashboard, which offers a retry.
    onAPIError: { errorURL: config.webUrl },
  });
}
