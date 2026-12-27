import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';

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
      githubAppId: '1',
      githubAppPrivateKey: expect.objectContaining({ type: 'private' }),
      openRouterApiKey: 'key',
      reviewModel: 'lab/model',
    });
  });

  it.each(Object.keys(env))('requires %s', (name) => {
    expect(() => loadConfig({ ...env, [name]: '' })).toThrow(`${name} is required`);
  });
});
