import { describe, expect, it } from 'vitest';
import { loadBaseConfig, loadConfig } from '../src/config/config.js';

const env = {
  DATABASE_URL: 'postgresql://user:hunter2@localhost:5432/db',
  REDIS_URL: 'redis://:hunter2@localhost:6379',
  WEB_URL: 'http://localhost:3001',
  GITHUB_APP_ID: '1',
  // Generated in setup-database.ts.
  GITHUB_APP_PRIVATE_KEY_PATH: process.env.GITHUB_APP_PRIVATE_KEY_PATH,
  OPENROUTER_API_KEY: 'key',
  REVIEW_MODEL: 'lab/model',
};

describe('loadConfig', () => {
  it('reads every setting', () => {
    expect(loadConfig(env)).toEqual({
      databaseUrl: env.DATABASE_URL,
      redisUrl: env.REDIS_URL,
      webUrl: env.WEB_URL,
      webCheckUrl: env.WEB_URL,
      apiUrl: null,
      githubAppId: '1',
      githubAppPrivateKey: expect.objectContaining({ type: 'private' }),
      installationKey: null,
      recorderImage: null,
      checkModel: null,
      updates: null,
      ai: { reviewAi: 'openrouter', openRouterApiKey: 'key', reviewModel: 'lab/model' },
    });
  });

  it('reads the second model', () => {
    expect(loadBaseConfig({ ...env, REVIEW_CHECK_MODEL: 'lab/better' }).checkModel).toBe('lab/better');
    expect(loadBaseConfig({ ...env, REVIEW_CHECK_MODEL: '' }).checkModel).toBeNull();
  });

  it('needs neither GitHub nor an AI if they are set up in the browser', () => {
    const { DATABASE_URL, REDIS_URL, WEB_URL } = env;
    const guided = { DATABASE_URL, REDIS_URL, WEB_URL, INSTALLATION_KEY: 'x'.repeat(32) };
    expect(loadBaseConfig(guided).installationKey).toBe(guided.INSTALLATION_KEY);
    expect(() => loadBaseConfig({ ...guided, INSTALLATION_KEY: 'short' })).toThrow('at least 32');
  });

  it('NFR-SEC-003: refuses to run without certificate checks', () => {
    expect(() => loadConfig({ ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toThrow(/certificate checks/);
  });

  it('reads where the API is', () => {
    expect(loadConfig({ ...env, API_URL: 'http://localhost:3000' }).apiUrl).toBe('http://localhost:3000');
    expect(() => loadConfig({ ...env, API_URL: 'localhost' })).toThrow(/API_URL/);
  });

  it.each(Object.keys(env))('requires %s', (name) => {
    expect(() => loadConfig({ ...env, [name]: '' })).toThrow(`${name} is required`);
  });
});
