import { type BackendConfig, parseDatabaseUrl, parseRedisUrl } from '@slopslap/backend';

// Reads the environment once at startup, so a bad value stops the process instead of failing a job.
export function loadConfig(env: NodeJS.ProcessEnv): BackendConfig {
  return {
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    redisUrl: parseRedisUrl(env.REDIS_URL),
  };
}
