import { execSync } from 'node:child_process';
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
}
