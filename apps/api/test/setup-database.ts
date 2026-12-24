import { execSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const TEST_DATABASE = 'slopslap_test';

// Recreates a dedicated test database and applies every migration to it.
// The development database is never modified.
export default async function setup(): Promise<void> {
  const url = new URL(
    process.env.TEST_DATABASE_SERVER_URL ?? 'postgresql://slopslap:slopslap@localhost:5432/postgres',
  );

  const client = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (cause) {
    throw new Error('PostgreSQL is not reachable. Start it with: docker compose up -d --wait', { cause });
  }
  await client.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${TEST_DATABASE}`);
  await client.end();

  url.pathname = `/${TEST_DATABASE}`;
  process.env.DATABASE_URL = url.href;
  execSync('pnpm exec prisma migrate deploy', { stdio: 'inherit' });

  process.env.GITHUB_APP_PRIVATE_KEY_PATH = createThrowawayKey();
}

// The API needs a valid key to start, but no test sends anything to GitHub.
function createThrowawayKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const path = join(mkdtempSync(join(tmpdir(), 'slopslap-test-')), 'github-app.pem');
  writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return path;
}
