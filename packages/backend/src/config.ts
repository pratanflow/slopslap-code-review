/** The settings that the API and the worker both need. Each app provides them under CONFIG. */
export interface BackendConfig {
  databaseUrl: string;
  redisUrl: string;
}

export const CONFIG = Symbol('CONFIG');

// Errors never include the rejected value because it may contain a password.

export function requireValue(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

export function parseDatabaseUrl(value: string | undefined): string {
  const url = requireValue('DATABASE_URL', value);
  if (!URL.canParse(url) || !/^postgres(ql)?:$/.test(new URL(url).protocol)) {
    throw new Error('DATABASE_URL must be a PostgreSQL connection URL.');
  }
  return url;
}

export function parseRedisUrl(value: string | undefined): string {
  const url = requireValue('REDIS_URL', value);
  if (!URL.canParse(url) || !/^rediss?:$/.test(new URL(url).protocol)) {
    throw new Error('REDIS_URL must be a Redis connection URL.');
  }
  return url;
}
