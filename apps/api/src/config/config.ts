import {
  type BackendConfig,
  parseDatabaseUrl,
  parseRedisUrl,
  readPrivateKey,
  requireValue,
} from '@slopslap/backend';

export interface Config extends BackendConfig {
  port: number;
  apiUrl: string;
  webUrl: string;
  authSecret: string;
  githubClientId: string;
  githubClientSecret: string;
  githubWebhookSecret: string;
}

// Reads the environment once at startup, so a bad value stops the process
// instead of failing a later request. Errors never include the rejected value
// because it may contain a password.
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    port: parsePort(env.PORT ?? '3000'),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    redisUrl: parseRedisUrl(env.REDIS_URL),
    apiUrl: parseOrigin('API_URL', env.API_URL),
    webUrl: parseOrigin('WEB_URL', env.WEB_URL),
    authSecret: parseSecret('BETTER_AUTH_SECRET', env.BETTER_AUTH_SECRET),
    githubClientId: requireValue('GITHUB_CLIENT_ID', env.GITHUB_CLIENT_ID),
    githubClientSecret: requireValue('GITHUB_CLIENT_SECRET', env.GITHUB_CLIENT_SECRET),
    githubAppId: requireValue('GITHUB_APP_ID', env.GITHUB_APP_ID),
    githubAppPrivateKey: readPrivateKey(env.GITHUB_APP_PRIVATE_KEY_PATH),
    githubWebhookSecret: parseSecret('GITHUB_WEBHOOK_SECRET', env.GITHUB_WEBHOOK_SECRET),
  };
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error('PORT must be a whole number from 1 to 65535.');
  }
  return port;
}

// Browsers compare origins exactly, so a path or trailing slash would break sign-in.
function parseOrigin(name: string, value: string | undefined): string {
  const url = requireValue(name, value);
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) || new URL(url).origin !== url) {
    throw new Error(`${name} must be an http(s) origin without a path, such as http://localhost:3000.`);
  }
  return url;
}

// A short secret could be guessed, which would let an attacker forge what it signs.
function parseSecret(name: string, value: string | undefined): string {
  const secret = requireValue(name, value);
  if (secret.length < 32) throw new Error(`${name} must have at least 32 characters.`);
  return secret;
}
