import { createPrivateKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface Config {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  apiUrl: string;
  webUrl: string;
  authSecret: string;
  githubClientId: string;
  githubClientSecret: string;
  githubAppId: string;
  githubAppPrivateKey: KeyObject;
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

function parseDatabaseUrl(value: string | undefined): string {
  if (!value) throw new Error('DATABASE_URL is required.');
  if (!URL.canParse(value) || !/^postgres(ql)?:$/.test(new URL(value).protocol)) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection URL.');
  }
  return value;
}

function parseRedisUrl(value: string | undefined): string {
  const url = requireValue('REDIS_URL', value);
  if (!URL.canParse(url) || !/^rediss?:$/.test(new URL(url).protocol)) {
    throw new Error('REDIS_URL must be a Redis connection URL.');
  }
  return url;
}

function requireValue(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is required.`);
  return value;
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

// The key stays in its own file, so it can be mounted as a secret and never appears in the environment.
function readPrivateKey(value: string | undefined): KeyObject {
  const path = requireValue('GITHUB_APP_PRIVATE_KEY_PATH', value);
  try {
    return createPrivateKey(readFileSync(path));
  } catch {
    throw new Error('GITHUB_APP_PRIVATE_KEY_PATH must point to a readable PEM private key.');
  }
}
