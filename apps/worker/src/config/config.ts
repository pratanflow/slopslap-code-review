import { join } from 'node:path';
import {
  type AiChoice,
  type BackendConfig,
  type GitHubAppSettings,
  parseDatabaseUrl,
  parseOrigin,
  parsePrivateKey,
  parseRedisUrl,
  readInstallationKey,
  readPrivateKey,
  requireCertificateChecks,
  requireValue,
} from '@slopslap/backend';
import { readAiSettings } from '../inference/connect-ai.js';

/** What the worker needs before anybody has set Slopslap up. */
export interface WorkerBaseConfig {
  databaseUrl: string;
  redisUrl: string;
  /** Where people open the dashboard. Published summaries link to it. */
  webUrl: string;
  /** Where the worker checks once a minute that the API works. Null if nobody measures the availability. */
  apiUrl: string | null;
  /** Where the worker checks that the dashboard works. It differs from webUrl if the operator chose a domain. */
  webCheckUrl: string;
  /**
   * Decrypts the secrets that setup saved. Set if the operator connects GitHub and chooses the AI in the browser. Null
   * if the environment has everything.
   */
  installationKey: string | null;
  /** The Docker image that records defects. It runs code under review, so it is null unless the operator wants that. */
  recorderImage: string | null;
  /**
   * A second, usually better model of the same AI. It checks only critical and high defects again, because it costs more.
   * Null if the operator does not want that.
   */
  checkModel: string | null;
  /** Where to ask for an update, and the version that runs. Null if the installer did not start this worker. */
  updates: { directory: string; version: string } | null;
}

export interface WorkerConfig extends WorkerBaseConfig, BackendConfig {
  /** Null if the operator chooses it in the browser. It can change at any time, so read it for each review. */
  ai: AiChoice | null;
}

// Reads the environment once at startup, so a bad value stops the process instead of failing a job.
export function loadBaseConfig(env: NodeJS.ProcessEnv): WorkerBaseConfig {
  requireCertificateChecks(env);
  return {
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    redisUrl: parseRedisUrl(env.REDIS_URL),
    webUrl: parseOrigin('WEB_URL', env.WEB_URL),
    webCheckUrl: parseOrigin('WEB_CHECK_URL', env.WEB_CHECK_URL || env.WEB_URL),
    apiUrl: env.API_URL ? parseOrigin('API_URL', env.API_URL) : null,
    installationKey: readInstallationKey(env),
    recorderImage: env.RECORDER_IMAGE || null,
    checkModel: env.REVIEW_CHECK_MODEL || null,
    updates:
      env.SLOPSLAP_HOME && env.SLOPSLAP_VERSION
        ? { directory: join(env.SLOPSLAP_HOME, 'update'), version: env.SLOPSLAP_VERSION }
        : null,
  };
}

/** Read everything from the environment. */
export function loadConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  return {
    ...loadBaseConfig(env),
    githubAppId: requireValue('GITHUB_APP_ID', env.GITHUB_APP_ID),
    githubAppPrivateKey: readPrivateKey(env.GITHUB_APP_PRIVATE_KEY_PATH),
    ai: { ...readAiSettings(env), reviewModel: requireValue('REVIEW_MODEL', env.REVIEW_MODEL) },
  };
}

/** Add the GitHub App that the operator connected in the browser. */
export function addGitHubApp(base: WorkerBaseConfig, app: GitHubAppSettings): WorkerConfig {
  return { ...base, githubAppId: app.appId, githubAppPrivateKey: parsePrivateKey(app.privateKey), ai: null };
}
