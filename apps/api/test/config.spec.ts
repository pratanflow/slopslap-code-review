import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';

const env = {
  DATABASE_URL: 'postgresql://user:hunter2@localhost:5432/db',
  REDIS_URL: 'redis://:hunter2@localhost:6379',
  API_URL: 'http://localhost:3000',
  WEB_URL: 'http://localhost:3001',
  BETTER_AUTH_SECRET: 'a-secret-with-at-least-32-characters',
  GITHUB_CLIENT_ID: 'client-id',
  GITHUB_CLIENT_SECRET: 'client-secret',
  GITHUB_APP_ID: '1',
  // Generated in setup-database.ts.
  GITHUB_APP_PRIVATE_KEY_PATH: process.env.GITHUB_APP_PRIVATE_KEY_PATH,
  GITHUB_WEBHOOK_SECRET: 'a-webhook-secret-with-32-characters',
};

describe('loadConfig', () => {
  it('uses port 3000 by default', () => {
    expect(loadConfig(env)).toEqual({
      port: 3000,
      databaseUrl: env.DATABASE_URL,
      redisUrl: env.REDIS_URL,
      apiUrl: env.API_URL,
      webUrl: env.WEB_URL,
      domain: null,
      authSecret: env.BETTER_AUTH_SECRET,
      githubClientId: env.GITHUB_CLIENT_ID,
      githubClientSecret: env.GITHUB_CLIENT_SECRET,
      githubAppId: env.GITHUB_APP_ID,
      githubAppPrivateKey: expect.objectContaining({ type: 'private' }),
      githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET,
      setup: null,
      operatorGithubIds: [],
      alertEmail: null,
    });
  });

  const email = { RESEND_API_KEY: 're_hunter2', ALERT_EMAIL_FROM: 'Slopslap <a@example.com>', ALERT_EMAIL_TO: 'b@example.com, c@example.com' };

  it('reads where alerts go', () => {
    expect(loadConfig({ ...env, ...email }).alertEmail).toEqual({
      resendApiKey: 're_hunter2',
      from: 'Slopslap <a@example.com>',
      to: ['b@example.com', 'c@example.com'],
    });
  });

  it.each(Object.keys(email))('requires %s if the others are set', (name) => {
    expect(() => loadConfig({ ...env, ...email, [name]: '' })).toThrow(`${name} is required`);
  });

  it.each(['nobody', 'a@example.com,', 'a@b@c', '<a@example.com'])('rejects the address %j', (ALERT_EMAIL_TO) => {
    expect(() => loadConfig({ ...env, ...email, ALERT_EMAIL_TO })).toThrow(/^ALERT_EMAIL_TO must contain/);
  });

  it('reads the domain, and refuses anything else', () => {
    const domain = { name: 'a.example.com', webUrl: 'https://a.example.com', apiUrl: 'https://a.example.com/backend' };
    expect(loadConfig({ ...env, DOMAIN: 'a.example.com' }).domain).toEqual(domain);
    expect(() => loadConfig({ ...env, DOMAIN: 'https://a.example.com' })).toThrow(/^DOMAIN must be a domain/);
  });

  it.each(['abc', '', '0', '65536', '3000.5', '-1'])('rejects PORT=%j', (PORT) => {
    expect(() => loadConfig({ ...env, PORT })).toThrow(/PORT/);
  });

  it.each(Object.keys(env).filter((name) => name !== 'GITHUB_WEBHOOK_SECRET'))('requires %s', (name) => {
    expect(() => loadConfig({ ...env, [name]: '' })).toThrow(`${name} is required`);
  });

  it('rejects another database type without exposing the password', () => {
    const load = () => loadConfig({ ...env, DATABASE_URL: 'mysql://user:hunter2@localhost/db' });
    expect(load).toThrow(/PostgreSQL/);
    expect(load).not.toThrow(/hunter2/);
  });

  it('rejects another queue store without exposing the password', () => {
    const load = () => loadConfig({ ...env, REDIS_URL: 'http://:hunter2@localhost:6379' });
    expect(load).toThrow(/Redis/);
    expect(load).not.toThrow(/hunter2/);
  });

  it.each(['localhost:3001', 'ftp://localhost', 'http://localhost:3001/', 'http://localhost/app'])(
    'rejects WEB_URL=%j',
    (WEB_URL) => {
      expect(() => loadConfig({ ...env, WEB_URL })).toThrow(/WEB_URL must be/);
    },
  );

  it.each([
    ['DATABASE_URL', 'postgresql://user:hunter2@db.example.com/db', false],
    ['DATABASE_URL', 'postgresql://user:hunter2@db.example.com/db?sslmode=require', false],
    ['DATABASE_URL', 'postgresql://user:hunter2@db.example.com/db?sslmode=verify-full', true],
    ['DATABASE_URL', 'postgresql://user:hunter2@10.0.0.5/db', false],
    ['DATABASE_URL', 'postgresql://user:hunter2@postgres/db', true],
    ['DATABASE_URL', 'postgresql://user:hunter2@db.beta.svc.cluster.local/db', true],
    ['DATABASE_URL', 'postgresql://user:hunter2@db.svc.cluster.local.example.com/db', false],
    ['REDIS_URL', 'redis://:hunter2@cache.example.com', false],
    ['REDIS_URL', 'rediss://:hunter2@cache.example.com', true],
    ['REDIS_URL', 'redis://127.0.0.1:6379', true],
    ['REDIS_URL', 'redis://[::1]:6379', true],
    ['API_URL', 'http://slopslap.example.com', false],
    ['API_URL', 'https://slopslap.example.com', true],
    ['WEB_URL', 'http://slopslap.example.com', false],
  ])('NFR-SEC-003: decides whether %s=%s is safe: %s', (name, value, isSafe) => {
    const load = () => loadConfig({ ...env, [name]: value });
    if (isSafe) return expect(load).not.toThrow();
    expect(load).toThrow(new RegExp(`^${name} must .*(verify-full|rediss:|https:)`));
    expect(load).not.toThrow(/hunter2/);
  });

  it('NFR-SEC-003: refuses to run without certificate checks', () => {
    expect(() => loadConfig({ ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toThrow(/certificate checks/);
  });

  it('rejects a private key path that does not contain a key', () => {
    const load = () => loadConfig({ ...env, GITHUB_APP_PRIVATE_KEY_PATH: 'package.json' });
    expect(load).toThrow(/PEM private key/);
  });

  it('reads the operators, and rejects a login in place of an ID', () => {
    expect(loadConfig({ ...env, OPERATOR_GITHUB_IDS: '101, 102' }).operatorGithubIds).toEqual(['101', '102']);
    expect(() => loadConfig({ ...env, OPERATOR_GITHUB_IDS: 'alice' })).toThrow(/numeric GitHub user IDs/);
  });

  it('needs no webhook secret, because webhooks are optional', () => {
    expect(loadConfig({ ...env, GITHUB_WEBHOOK_SECRET: '' }).githubWebhookSecret).toBeNull();
  });

  it.each(['BETTER_AUTH_SECRET', 'GITHUB_WEBHOOK_SECRET'])('rejects a short %s without exposing it', (name) => {
    const load = () => loadConfig({ ...env, [name]: 'hunter2' });
    expect(load).toThrow(/at least 32/);
    expect(load).not.toThrow(/hunter2/);
  });
});
