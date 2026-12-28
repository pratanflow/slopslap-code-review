import { Global, Module } from '@nestjs/common';
import { CONFIG, ConfigError, PrismaService, readGitHubApp, readInstallation } from '@slopslap/backend';
import { addGitHubApp, type BaseConfig, type Config, loadBaseConfig, loadConfig } from './config.js';

export { CONFIG };

/** Read the settings from the environment, and the GitHub App from the database if it was connected in the browser. */
async function readConfig(env: NodeJS.ProcessEnv): Promise<Config> {
  const base = loadBaseConfig(env);
  if (!base.setup) return loadConfig(env);
  const app = await readSavedApp(base);
  if (!app) throw new ConfigError('No GitHub App is connected yet.');
  return addGitHubApp(base, app);
}

/** Return the GitHub App that was connected in the browser, or null if there is none yet. */
export async function readSavedApp({ databaseUrl, setup }: BaseConfig) {
  // The modules of the database need the settings, so they do not exist yet.
  const prisma = new PrismaService({ databaseUrl });
  try {
    return setup && readGitHubApp(await readInstallation(prisma), setup.installationKey);
  } finally {
    await prisma.$disconnect();
  }
}

@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: () => readConfig(process.env) }],
  exports: [CONFIG],
})
export class ConfigModule {}

/** For the time before a GitHub App is connected. */
@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: () => loadBaseConfig(process.env) }],
  exports: [CONFIG],
})
export class BaseConfigModule {}
