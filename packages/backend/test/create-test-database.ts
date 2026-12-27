import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Recreate a test database with every migration, and return its URL. The development database is
 * never modified. Use one name per app, because the apps' tests run at the same time.
 */
export async function createTestDatabase(name: `slopslap_test_${string}`): Promise<string> {
  const url = await createEmptyDatabase(name);
  execSync('pnpm exec prisma migrate deploy', {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
  return url;
}

export async function createEmptyDatabase(name: `slopslap_test_${string}`): Promise<string> {
  const url = new URL(
    process.env.TEST_DATABASE_SERVER_URL ?? 'postgresql://slopslap:slopslap@localhost:5432/postgres',
  );

  const client = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (cause) {
    throw new Error('PostgreSQL is not reachable. Start it with: docker compose up -d --wait', { cause });
  }
  await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${name}`);
  await client.end();

  url.pathname = `/${name}`;
  return url.href;
}
