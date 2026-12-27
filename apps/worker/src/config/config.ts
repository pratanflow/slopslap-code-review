import {
  type BackendConfig,
  parseDatabaseUrl,
  parseOrigin,
  parseRedisUrl,
  readPrivateKey,
  requireCertificateChecks,
  requireValue,
} from '@slopslap/backend';

export interface WorkerConfig extends BackendConfig {
  /** Where people open the dashboard. Published summaries link to it. */
  webUrl: string;
  /** Where the worker checks once a minute that the API works. Null if nobody measures the availability. */
  apiUrl: string | null;
  openRouterApiKey: string;
  /** Finds and verifies the claims. OpenRouter's ID, such as "author/model". */
  reviewModel: string;
}

// Reads the environment once at startup, so a bad value stops the process instead of failing a job.
export function loadConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  requireCertificateChecks(env);
  return {
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    redisUrl: parseRedisUrl(env.REDIS_URL),
    webUrl: parseOrigin('WEB_URL', env.WEB_URL),
    apiUrl: env.API_URL ? parseOrigin('API_URL', env.API_URL) : null,
    githubAppId: requireValue('GITHUB_APP_ID', env.GITHUB_APP_ID),
    githubAppPrivateKey: readPrivateKey(env.GITHUB_APP_PRIVATE_KEY_PATH),
    openRouterApiKey: requireValue('OPENROUTER_API_KEY', env.OPENROUTER_API_KEY),
    reviewModel: requireValue('REVIEW_MODEL', env.REVIEW_MODEL),
  };
}
