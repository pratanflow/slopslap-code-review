import { createPrivateKey, type KeyObject } from 'node:crypto';
import { ConfigError } from '../config.js';
import type { Installation, PrismaClient, ReviewAi } from '../generated/prisma/client.js';
import { decryptSecret, encryptSecret } from './secrets.js';

/** The GitHub App of this installation. */
export interface GitHubAppSettings {
  appId: string;
  /** The name of the App in addresses on GitHub. */
  slug: string;
  clientId: string;
  clientSecret: string;
  /** In PEM format. */
  privateKey: string;
  webhookSecret: string | null;
}

/** What asks the model, and which one. */
export interface AiChoice {
  reviewAi: ReviewAi;
  reviewModel: string;
  /** Null if an installed tool is used. */
  openRouterApiKey: string | null;
}

/** The variable that lets the operator set Slopslap up in the browser. Null if the environment configures everything. */
export function readInstallationKey(env: NodeJS.ProcessEnv): string | null {
  const key = env.INSTALLATION_KEY;
  if (!key) return null;
  if (key.length < 32) throw new ConfigError('INSTALLATION_KEY must have at least 32 characters.');
  return key;
}

export function parsePrivateKey(pem: string): KeyObject {
  try {
    return createPrivateKey(pem);
  } catch {
    throw new ConfigError('The private key of the GitHub App must be a PEM private key.');
  }
}

export function readInstallation(prisma: PrismaClient): Promise<Installation | null> {
  return prisma.installation.findUnique({ where: { id: 1 } });
}

/** Change the only row, and create it if necessary. */
export async function updateInstallation(prisma: PrismaClient, data: Partial<Omit<Installation, 'id'>>): Promise<void> {
  await prisma.installation.upsert({ where: { id: 1 }, create: data, update: data });
}

export async function saveGitHubApp(prisma: PrismaClient, key: string, app: GitHubAppSettings): Promise<void> {
  await updateInstallation(prisma, {
    githubAppId: app.appId,
    githubAppSlug: app.slug,
    githubClientId: app.clientId,
    githubClientSecret: encryptSecret(key, 'githubClientSecret', app.clientSecret),
    githubPrivateKey: encryptSecret(key, 'githubPrivateKey', app.privateKey),
    githubWebhookSecret: app.webhookSecret && encryptSecret(key, 'githubWebhookSecret', app.webhookSecret),
  });
}

/** Return the saved GitHub App, or null if there is none yet. */
export function readGitHubApp(installation: Installation | null, key: string): GitHubAppSettings | null {
  if (!installation) return null;
  const { githubAppId, githubAppSlug, githubClientId, githubClientSecret, githubPrivateKey, githubWebhookSecret } =
    installation;
  if (!githubAppId || !githubAppSlug || !githubClientId || !githubClientSecret || !githubPrivateKey) return null;
  return {
    appId: githubAppId,
    slug: githubAppSlug,
    clientId: githubClientId,
    clientSecret: decryptSecret(key, 'githubClientSecret', githubClientSecret),
    privateKey: decryptSecret(key, 'githubPrivateKey', githubPrivateKey),
    webhookSecret: githubWebhookSecret && decryptSecret(key, 'githubWebhookSecret', githubWebhookSecret),
  };
}

export function encryptApiKey(key: string, apiKey: string): string {
  return encryptSecret(key, 'openRouterApiKey', apiKey);
}

/** Read the choice from the installation or from a test request. Null if there is none yet. */
export function readAiChoice(
  saved: Pick<Installation, 'reviewAi' | 'reviewModel' | 'openRouterApiKey'> | null,
  key: string,
): AiChoice | null {
  if (!saved?.reviewAi || !saved.reviewModel) return null;
  const { reviewAi, reviewModel, openRouterApiKey } = saved;
  return {
    reviewAi,
    reviewModel,
    openRouterApiKey: openRouterApiKey && decryptSecret(key, 'openRouterApiKey', openRouterApiKey),
  };
}
