import { execSync } from 'node:child_process';
import { createTestDatabase } from '../../../packages/backend/test/create-test-database.js';
import { createThrowawayKey } from '../../../packages/backend/test/create-throwaway-key.js';

export default async function setup(): Promise<void> {
  process.env.DATABASE_URL = await createTestDatabase('slopslap_test_api');
  process.env.GITHUB_APP_PRIVATE_KEY_PATH = createThrowawayKey();
  process.env.BACKUP_POSTGRES_CONTAINER ||= run('docker compose ps --quiet postgres');
  // CI always has them, so there the tests fail instead.
  const hasTools = process.env.BACKUP_POSTGRES_CONTAINER || run('pg_dump --version') || process.env.CI;
  if (!hasTools) {
    process.env.WITHOUT_BACKUP_TOOLS = 'true';
    console.warn('Skipping the backup tests, because neither "docker compose" nor pg_dump works here. CI runs them.');
  }
}

/** Return what the command prints, or nothing if it does not work. */
function run(command: string): string {
  try {
    return execSync(command, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}
