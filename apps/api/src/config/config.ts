import {
  API_PREFIX,
  type BackendConfig,
  ConfigError,
  type GitHubAppSettings,
  isDomain,
  parseDatabaseUrl,
  parseOrigin,
  parsePrivateKey,
  parseRedisUrl,
  readInstallationKey,
  readPrivateKey,
  requireCertificateChecks,
  requireValue,
} from '@slopslap/backend';

/** What the API needs before anybody has set it up. */
export interface BaseConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  apiUrl: string;
  webUrl: string;
  /** Where the dashboard and the API are reachable as well, if the operator chose a domain (ADR 0025). */
  domain: DomainAddress | null;
  authSecret: string;
  /** Set if the operator connects GitHub and chooses the AI in the browser. Null if the environment has everything. */
  setup: SetupSecrets | null;
  /** GitHub user IDs of the people who may monitor the queue. The person who set Slopslap up is not listed here. */
  operatorGithubIds: string[];
  /** Null if alerts only appear on the operations page. */
  alertEmail: AlertEmail | null;
}

export interface DomainAddress {
  name: string;
  webUrl: string;
  /** With a path, because both share the domain. */
  apiUrl: string;
}

export interface SetupSecrets {
  /** Encrypts the secrets that setup saves. */
  installationKey: string;
  /** Proves that somebody may set this installation up. */
  code: string;
}

export interface Config extends BaseConfig, BackendConfig {
  githubClientId: string;
  githubClientSecret: string;
  /** Null if GitHub sends no webhooks. */
  githubWebhookSecret: string | null;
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
export function loadBaseConfig(env: NodeJS.ProcessEnv): BaseConfig {
  requireCertificateChecks(env);
  return {
    port: parsePort(env.PORT ?? '3000'),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    redisUrl: parseRedisUrl(env.REDIS_URL),
    apiUrl: parseOrigin('API_URL', env.API_URL),
    webUrl: parseOrigin('WEB_URL', env.WEB_URL),
    domain: env.DOMAIN ? describeDomain(env.DOMAIN) : null,
    authSecret: parseSecret('BETTER_AUTH_SECRET', env.BETTER_AUTH_SECRET),
    setup: readSetupSecrets(env),
    operatorGithubIds: parseGithubIds('OPERATOR_GITHUB_IDS', env.OPERATOR_GITHUB_IDS),
    alertEmail: readAlertEmail(env),
  };
}

/** Read everything from the environment. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    ...loadBaseConfig(env),
    githubClientId: requireValue('GITHUB_CLIENT_ID', env.GITHUB_CLIENT_ID),
    githubClientSecret: requireValue('GITHUB_CLIENT_SECRET', env.GITHUB_CLIENT_SECRET),
    githubAppId: requireValue('GITHUB_APP_ID', env.GITHUB_APP_ID),
    githubAppPrivateKey: readPrivateKey(env.GITHUB_APP_PRIVATE_KEY_PATH),
    // Without webhooks, the regular check notices every change (ADR 0022).
    githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET
      ? parseSecret('GITHUB_WEBHOOK_SECRET', env.GITHUB_WEBHOOK_SECRET)
      : null,
  };
}

/** Add the GitHub App that the operator connected in the browser. */
export function addGitHubApp(base: BaseConfig, app: GitHubAppSettings): Config {
  return {
    ...base,
    githubClientId: app.clientId,
    githubClientSecret: app.clientSecret,
    githubAppId: app.appId,
    githubAppPrivateKey: parsePrivateKey(app.privateKey),
    githubWebhookSecret: app.webhookSecret,
  };
}

export function describeDomain(name: string): DomainAddress {
  if (!isDomain(name)) throw new ConfigError('DOMAIN must be a domain, such as slopslap.example.com.');
  return { name, webUrl: `https://${name}`, apiUrl: `https://${name}${API_PREFIX}` };
}

function readSetupSecrets(env: NodeJS.ProcessEnv): SetupSecrets | null {
  const installationKey = readInstallationKey(env);
  if (!installationKey) return null;
  // Whoever knows it can take over an installation that is not set up yet, so it must not be guessable.
  const code = requireValue('SETUP_CODE', env.SETUP_CODE);
  if (code.length < 20) throw new ConfigError('SETUP_CODE must have at least 20 characters.');
  return { installationKey, code };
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
