import { createTestDatabase } from '../../../packages/backend/test/create-test-database.js';

export default async function setup(): Promise<void> {
  process.env.DATABASE_URL = await createTestDatabase('slopslap_test_worker');
}
