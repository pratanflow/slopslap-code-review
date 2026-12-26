import {
  type BackendConfig,
  parseDatabaseUrl,
  parseRedisUrl,
  readPrivateKey,
  requireValue,
} from '@slopslap/backend';

// Reads the environment once at startup, so a bad value stops the process instead of failing a job.
export function loadConfig(env: NodeJS.ProcessEnv): BackendConfig {
  return {
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    redisUrl: parseRedisUrl(env.REDIS_URL),
    githubAppId: requireValue('GITHUB_APP_ID', env.GITHUB_APP_ID),
    githubAppPrivateKey: readPrivateKey(env.GITHUB_APP_PRIVATE_KEY_PATH),
  };
}
