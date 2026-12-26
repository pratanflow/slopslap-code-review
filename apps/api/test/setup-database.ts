import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase } from '../../../packages/backend/test/create-test-database.js';

export default async function setup(): Promise<void> {
  process.env.DATABASE_URL = await createTestDatabase('slopslap_test_api');
  process.env.GITHUB_APP_PRIVATE_KEY_PATH = createThrowawayKey();
}

// The API needs a valid key to start, but no test sends anything to GitHub.
function createThrowawayKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const path = join(mkdtempSync(join(tmpdir(), 'slopslap-test-')), 'github-app.pem');
  writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  return path;
}
