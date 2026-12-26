import { createTestDatabase } from '../../../packages/backend/test/create-test-database.js';
import { createThrowawayKey } from '../../../packages/backend/test/create-throwaway-key.js';

export default async function setup(): Promise<void> {
  process.env.DATABASE_URL = await createTestDatabase('slopslap_test_worker');
  process.env.GITHUB_APP_PRIVATE_KEY_PATH = createThrowawayKey();
}
