import {
  type BackendConfig,
  ConfigError,
  parseDatabaseUrl,
  parseOrigin,
  parseRedisUrl,
  readPrivateKey,
  requireCertificateChecks,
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
  /** GitHub user IDs of the people who may monitor the queue. */
  operatorGithubIds: string[];
  /** Null if alerts only appear on the operations page. */
  alertEmail: AlertEmail | null;
}

export interface AlertEmail {
  resendApiKey: string;
  /** Such as "Slopslap <alerts@example.com>". */
  from: string;
  to: string[];
}

// Reads the environment once at startup, so a bad value stops the process
// instead of failing a later request. Errors never include the rejected value
// because it may contain a password.
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  requireCertificateChecks(env);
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
    operatorGithubIds: parseGithubIds('OPERATOR_GITHUB_IDS', env.OPERATOR_GITHUB_IDS),
    alertEmail: readAlertEmail(env),
  };
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new ConfigError('PORT must be a whole number from 1 to 65535.');
  }
  return port;
}

// Use IDs because a login can be renamed and then taken by someone else.
function parseGithubIds(name: string, value = ''): string[] {
  const ids = value.split(',').map((id) => id.trim()).filter(Boolean);
  if (ids.some((id) => !/^\d+$/.test(id))) {
    throw new ConfigError(`${name} must be a comma-separated list of numeric GitHub user IDs.`);
  }
  return ids;
}

/** All three settings or none, so a missing one cannot silence the alerts unnoticed. */
function readAlertEmail(env: NodeJS.ProcessEnv): AlertEmail | null {
  if (!env.RESEND_API_KEY && !env.ALERT_EMAIL_FROM && !env.ALERT_EMAIL_TO) return null;
  const to = requireValue('ALERT_EMAIL_TO', env.ALERT_EMAIL_TO);
  return {
    resendApiKey: requireValue('RESEND_API_KEY', env.RESEND_API_KEY),
    from: checkAddress('ALERT_EMAIL_FROM', requireValue('ALERT_EMAIL_FROM', env.ALERT_EMAIL_FROM)),
    to: to.split(',').map((address) => checkAddress('ALERT_EMAIL_TO', address.trim())),
  };
}

/** Accept "name@example.com" and "Name <name@example.com>". */
function checkAddress(name: string, value: string): string {
  if (!/^([^<>@,]*<[^<>@,\s]+@[^<>@,\s]+>|[^<>@,\s]+@[^<>@,\s]+)$/.test(value)) {
    throw new ConfigError(`${name} must contain email addresses, such as alerts@example.com.`);
  }
  return value;
}

// A short secret could be guessed, which would let an attacker forge what it signs.
function parseSecret(name: string, value: string | undefined): string {
  const secret = requireValue(name, value);
  if (secret.length < 32) throw new ConfigError(`${name} must have at least 32 characters.`);
  return secret;
}
