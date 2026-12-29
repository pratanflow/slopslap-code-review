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
  const { hostname, searchParams } = new URL(url);
  if (!isInternal(hostname) && searchParams.get('sslmode') !== 'verify-full') {
    throw new ConfigError('DATABASE_URL must end with ?sslmode=verify-full, because the server is on another network.');
  }
  return url;
}

export function parseRedisUrl(value: string | undefined): string {
  const url = requireValue('REDIS_URL', value);
  if (!URL.canParse(url) || !/^rediss?:$/.test(new URL(url).protocol)) {
    throw new ConfigError('REDIS_URL must be a Redis connection URL.');
  }
  const { hostname, protocol } = new URL(url);
  if (!isInternal(hostname) && protocol !== 'rediss:') {
    throw new ConfigError('REDIS_URL must start with rediss://, because the server is on another network.');
  }
  return url;
}

/** Whether only this computer or its private network can see the traffic, as in Docker Compose and Kubernetes. */
function isInternal(hostname: string): boolean {
  return /^(\[::1\]|127(\.\d+){3}|[^.:]+|.+\.svc\.cluster\.local)$/.test(hostname);
}

/** Refuse a setting that makes Node.js accept any server certificate (NFR-SEC-003). */
export function requireCertificateChecks(env: NodeJS.ProcessEnv): void {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new ConfigError('NODE_TLS_REJECT_UNAUTHORIZED must not turn off certificate checks.');
  }
}

// Browsers compare origins exactly, so a path or trailing slash would break sign-in.
export function parseOrigin(name: string, value: string | undefined): string {
  const url = requireValue(name, value);
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol) || new URL(url).origin !== url) {
    throw new ConfigError(`${name} must be an http(s) origin without a path, such as http://localhost:3000.`);
  }
  if (!isInternal(new URL(url).hostname) && !url.startsWith('https:')) {
    throw new ConfigError(`${name} must start with https://, because others could read the traffic.`);
  }
  return url;
}

/** Where the proxy of the machine passes requests on to the API (deploy/linux/Caddyfile). */
export const API_PREFIX = '/backend';

/** Whether it is a host name with at least one dot, and nothing that a shell, a URL, or a settings file would misread. */
export function isDomain(value: string): boolean {
  const label = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
  return value.length <= 253 && new RegExp(`^(${label}\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$`).test(value);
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
