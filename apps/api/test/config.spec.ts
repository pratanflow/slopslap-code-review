import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config.js';

const databaseUrl = 'postgresql://user:hunter2@localhost:5432/db';

describe('loadConfig', () => {
  it('uses port 3000 by default', () => {
    expect(loadConfig({ DATABASE_URL: databaseUrl })).toEqual({ port: 3000, databaseUrl });
  });

  it.each(['abc', '', '0', '65536', '3000.5', '-1'])('rejects PORT=%j', (PORT) => {
    expect(() => loadConfig({ PORT, DATABASE_URL: databaseUrl })).toThrow(/PORT/);
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL is required/);
  });

  it('rejects another database type without exposing the password', () => {
    const load = () => loadConfig({ DATABASE_URL: 'mysql://user:hunter2@localhost/db' });
    expect(load).toThrow(/PostgreSQL/);
    expect(load).not.toThrow(/hunter2/);
  });
});
