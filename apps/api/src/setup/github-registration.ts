import { createPublicKey, randomBytes } from 'node:crypto';
import { type GitHubAppSettings, parsePrivateKey, signAppJwt } from '@slopslap/backend';
import { AUTH_PATH } from '../auth/auth.js';
import type { BaseConfig } from '../config/config.js';
import { WEBHOOK_PATH } from '../webhooks/webhook.controller.js';

const API = 'https://api.github.com';
const TIMEOUT_MS = 15 * 1000;
/** Where GitHub sends the browser after it created the App. */
export const CREATED_PATH = '/setup/github-app/created';

/** What the App may do. Slopslap needs all of it (docs/setup.md). */
const PERMISSIONS = {
  administration: 'read',
  contents: 'read',
  metadata: 'read',
  pull_requests: 'write',
  members: 'read',
  // GitHub's API calls it email_addresses, but rejects that name in the description of a new App.
  emails: 'read',
};

/** GitHub did not accept the values, or could not be asked. The reason is safe to show. */
export class RegistrationError extends Error {
  constructor(readonly reason: 'invalid' | 'permissions' | 'unavailable') {
    super(`The GitHub App cannot be used: ${reason}.`);
  }
}

/** Describe the App, so that GitHub creates it after one confirmation. */
export function createManifest({ apiUrl, webUrl }: BaseConfig, receivesWebhooks: boolean): object {
  return {
    // Names are unique on all of GitHub. The user can change it there.
    name: `Slopslap ${randomBytes(4).toString('hex')}`,
    url: webUrl,
    redirect_url: `${apiUrl}${CREATED_PATH}`,
    callback_urls: [`${apiUrl}${AUTH_PATH}/callback/github`],
    setup_url: webUrl,
    // Only the account that owns the App can install it.
    public: false,
    default_permissions: PERMISSIONS,
    // Without them, GitHub gets no address that it could not reach.
    ...(receivesWebhooks && {
      hook_attributes: { url: `${apiUrl}${WEBHOOK_PATH}`, active: true },
      default_events: ['pull_request'],
    }),
  };
}

/** The page on GitHub that receives the manifest. */
export function newAppPage(organization: string | null, state: string): string {
  const path = organization ? `/organizations/${encodeURIComponent(organization)}/settings/apps/new` : '/settings/apps/new';
  return `https://github.com${path}?state=${encodeURIComponent(state)}`;
}

interface CreatedApp {
  id: number;
  slug: string;
  client_id: string;
  client_secret: string;
  webhook_secret: string | null;
  pem: string;
}

/** Exchange the code that GitHub sent for the values of the new App. This works once. */
export async function receiveCreatedApp(code: string, receivesWebhooks: boolean): Promise<GitHubAppSettings> {
  const app = await ask<CreatedApp>(`/app-manifests/${encodeURIComponent(code)}/conversions`, { method: 'POST' });
  if (!app.id || !app.slug || !app.client_id || !app.client_secret || !app.pem) throw new RegistrationError('invalid');
  return {
    appId: String(app.id),
    slug: app.slug,
    clientId: app.client_id,
    clientSecret: app.client_secret,
    privateKey: app.pem,
    webhookSecret: receivesWebhooks ? app.webhook_secret : null,
  };
}

/** Complete the values that the operator entered by hand, and make sure that they belong together. */
export async function checkEnteredApp(entered: Omit<GitHubAppSettings, 'slug' | 'clientId'>): Promise<GitHubAppSettings> {
  let token: string;
  try {
    const key = parsePrivateKey(entered.privateKey);
    // GitHub only creates RSA keys, and signing with another one fails.
    if (createPublicKey(key).asymmetricKeyType !== 'rsa') throw new Error();
    token = signAppJwt(entered.appId, key);
  } catch {
    throw new RegistrationError('invalid');
  }
  const app = await ask<{ slug: string; client_id: string; permissions: Record<string, string> }>('/app', {
    headers: { authorization: `Bearer ${token}` },
  });
  const hasAll = Object.entries(PERMISSIONS).every(
    // The API leaves out the permissions for accounts of users.
    ([name, level]) =>
      name === 'emails' || app.permissions[name] === level || (level === 'read' && app.permissions[name]),
  );
  if (!hasAll) throw new RegistrationError('permissions');
  return { ...entered, slug: app.slug, clientId: app.client_id };
}

async function ask<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...init,
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return (await response.json()) as T;
  } catch {
    throw new RegistrationError('unavailable');
  }
  throw new RegistrationError(response.status >= 500 || response.status === 429 ? 'unavailable' : 'invalid');
}
