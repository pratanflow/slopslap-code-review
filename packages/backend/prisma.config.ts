import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env files. Variables already set take precedence.
// The API's file is the one that every setup has.
const envFile = '../../apps/api/.env';
if (existsSync(envFile)) loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Generating the client needs no database, so a missing URL is allowed here.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
