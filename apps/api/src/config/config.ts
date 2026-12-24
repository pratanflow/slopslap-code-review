export interface Config {
  port: number;
  databaseUrl: string;
  apiUrl: string;
  webUrl: string;
  authSecret: string;
  githubClientId: string;
  githubClientSecret: string;
}

// Reads the environment once at startup, so a bad value stops the process
// instead of failing a later request. Errors never include the rejected value
// because it may contain a password.
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return {
    port: parsePort(env.PORT ?? '3000'),
    databaseUrl: parseDatabaseUrl(env.DATABASE_URL),
    apiUrl: parseOrigin('API_URL', env.API_URL),
    webUrl: parseOrigin('WEB_URL', env.WEB_URL),
    authSecret: parseAuthSecret(env.BETTER_AUTH_SECRET),
    githubClientId: requireValue('GITHUB_CLIENT_ID', env.GITHUB_CLIENT_ID),
    githubClientSecret: requireValue('GITHUB_CLIENT_SECRET', env.GITHUB_CLIENT_SECRET),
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

// This secret signs session cookies and encrypts GitHub tokens.
function parseAuthSecret(value: string | undefined): string {
  const secret = requireValue('BETTER_AUTH_SECRET', value);
  if (secret.length < 32) throw new Error('BETTER_AUTH_SECRET must have at least 32 characters.');
  return secret;
}
