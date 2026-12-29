import { Logger } from '@nestjs/common';
import { API_PREFIX, describeError, type PrismaClient, recordSecurityEvent } from '@slopslap/backend';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { Config } from '../config/config.js';

export const AUTH_PATH = '/api/auth';

const logger = new Logger('Auth');

export type Auth = ReturnType<typeof createAuthAt>;

/**
 * Sign people in at the usual address, and at the domain if there is one. Each address has its own cookies and its own
 * way back from GitHub, so each one needs its own Better Auth. They share the sessions in the database.
 */
export function createAuth(config: Config, prisma: PrismaClient): Auth {
  const { domain } = config;
  const usual = createAuthAt(config, config, prisma);
  if (!domain) return usual;
  const atDomain = createAuthAt(config, domain, prisma);
  return {
    ...usual,
    handler: (request: Request) => {
      const url = new URL(request.url);
      if (url.host !== domain.name) return usual.handler(request);
      // The proxy removed the prefix, but Better Auth compares the whole address.
      return atDomain.handler(new Request(`${domain.webUrl}${API_PREFIX}${url.pathname}${url.search}`, request));
    },
    api: {
      ...usual.api,
      getSession: ((input: Parameters<Auth['api']['getSession']>[0]) =>
        (new Headers(input!.headers).get('host') === domain.name ? atDomain : usual).api.getSession(input)) as Auth['api']['getSession'],
    },
  };
}

function createAuthAt(config: Config, address: { apiUrl: string; webUrl: string }, prisma: PrismaClient) {
  return betterAuth({
    baseURL: `${address.apiUrl}${AUTH_PATH}`,
    secret: config.authSecret,
    trustedOrigins: [address.webUrl],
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
    onAPIError: { errorURL: address.webUrl },
  });
}
