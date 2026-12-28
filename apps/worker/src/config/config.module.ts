import { Global, Module } from '@nestjs/common';
import { CONFIG, ConfigError, PrismaService, readGitHubApp, readInstallation } from '@slopslap/backend';
import { addGitHubApp, loadBaseConfig, loadConfig, type WorkerConfig } from './config.js';

/** Read the settings from the environment, and the GitHub App from the database if it was connected in the browser. */
async function readConfig(env: NodeJS.ProcessEnv): Promise<WorkerConfig> {
  const base = loadBaseConfig(env);
  if (!base.installationKey) return loadConfig(env);
  // The modules of the database need the settings, so they do not exist yet.
  const prisma = new PrismaService(base);
  try {
    const app = readGitHubApp(await readInstallation(prisma), base.installationKey);
    if (!app) throw new ConfigError('No GitHub App is connected yet.');
    return addGitHubApp(base, app);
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

/** For the time before Slopslap is set up. */
@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: () => loadBaseConfig(process.env) }],
  exports: [CONFIG],
})
export class BaseConfigModule {}
