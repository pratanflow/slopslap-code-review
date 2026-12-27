import { createTestDatabase } from '../../../packages/backend/test/create-test-database.js';

/** Start with an empty database, so the check has to find its earlier comments on GitHub. */
export default async function setup(): Promise<void> {
  process.env.DATABASE_URL = await createTestDatabase('slopslap_test_github');
}
