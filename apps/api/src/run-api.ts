import type { INestApplication, LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { type BaseConfig, loadBaseConfig } from './config/config.js';
import { readSavedApp } from './config/config.module.js';
import { configureApp, configureSetup } from './configure-app.js';
import { AlertLoop } from './operations/alert-loop.js';
import { PullRequestChecks } from './reviews/pull-request-checks.js';
import { ReviewLoop } from './reviews/review-loop.js';
import { SetupChange } from './setup/setup-change.js';
import { FirstSetupModule } from './setup/setup.module.js';

/** Start the API. Until a GitHub App is connected in the browser, only the setup answers. */
export async function runApi(env: NodeJS.ProcessEnv, logger: LoggerService): Promise<void> {
  const config = loadBaseConfig(env);
  for (;;) {
    const isReady = !config.setup || (await readSavedApp(config));
    const app = await (isReady ? startApi(config, logger) : startSetup(config, logger));
    await app.get(SetupChange, { strict: false }).happened;
    await app.close();
  }
}

async function startSetup({ port }: BaseConfig, logger: LoggerService): Promise<INestApplication> {
  const app = await NestFactory.create(FirstSetupModule, { logger });
  configureSetup(app);
  app.enableShutdownHooks();
  await app.listen(port);
  logger.log('Waiting for the setup in the browser.');
  return app;
}

async function startApi({ port }: BaseConfig, logger: LoggerService): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, { logger });
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(port);
  // Started here and not by a lifecycle hook, so tests can run each step themselves.
  app.get(ReviewLoop).start();
  app.get(PullRequestChecks).start();
  app.get(AlertLoop).start();
  return app;
}
