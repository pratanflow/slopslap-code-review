import { createPrivateKey, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** The settings that the API and the worker both need. Each app provides them under CONFIG. */
export interface BackendConfig {
  databaseUrl: string;
  redisUrl: string;
  githubAppId: string;
  githubAppPrivateKey: KeyObject;
}

export const CONFIG = Symbol('CONFIG');

/** A setting is missing or wrong. The message never includes the rejected value, because it may be a password. */
export class ConfigError extends Error {}

export function requireValue(name: string, value: string | undefined): string {
  if (!value) throw new ConfigError(`${name} is required.`);
  return value;
}

export function parseDatabaseUrl(value: string | undefined): string {
  const url = requireValue('DATABASE_URL', value);
  if (!URL.canParse(url) || !/^postgres(ql)?:$/.test(new URL(url).protocol)) {
    throw new ConfigError('DATABASE_URL must be a PostgreSQL connection URL.');
  }
  return url;
}

export function parseRedisUrl(value: string | undefined): string {
  const url = requireValue('REDIS_URL', value);
  if (!URL.canParse(url) || !/^rediss?:$/.test(new URL(url).protocol)) {
    throw new ConfigError('REDIS_URL must be a Redis connection URL.');
  }
  return url;
}

// Browsers compare origins exactly, so a path or trailing slash would break sign-in.
export function parseOrigin(name: string, value: string | undefined): string {
  const url = requireValue(name, value);
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) || new URL(url).origin !== url) {
    throw new ConfigError(`${name} must be an http(s) origin without a path, such as http://localhost:3000.`);
  }
  return url;
}

// The key stays in its own file, so it can be mounted as a secret and never appears in the environment.
export function readPrivateKey(value: string | undefined): KeyObject {
  const path = requireValue('GITHUB_APP_PRIVATE_KEY_PATH', value);
  try {
    return createPrivateKey(readFileSync(path));
  } catch {
    throw new ConfigError('GITHUB_APP_PRIVATE_KEY_PATH must point to a readable PEM private key.');
  }
}
