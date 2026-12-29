import 'reflect-metadata';
import { setTimeout } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { JsonLogger, logCrashes, PrismaService, readInstallation } from '@slopslap/backend';
import { loadBaseConfig } from './config/config.js';
import { AvailabilityChecks } from './operations/availability-checks.js';
import { ChangeRecordings } from './recordings/change-recordings.js';
import { SummaryUpdates } from './reports/summary-updates.js';
import { AiSetup } from './setup/ai-setup.js';
import { FirstSetupModule } from './setup/first-setup.module.js';
import { MachineTasks } from './setup/machine-tasks.js';
import { SoftwareUpdates } from './setup/software-updates.js';
import { WorkerModule } from './worker.module.js';

const SETUP_INTERVAL_MS = 3 * 1000;

// A standalone application context: NestJS modules and lifecycle hooks
// without an HTTP server.
const logger = new JsonLogger('worker');
logCrashes(logger);
if (loadBaseConfig(process.env).installationKey) await waitForSetup();
const app = await NestFactory.createApplicationContext(WorkerModule, { logger });
app.enableShutdownHooks();
app.get(SummaryUpdates).start();
app.get(AvailabilityChecks).start();
app.get(ChangeRecordings).start();
app.get(AiSetup).start();
app.get(MachineTasks).start();
app.get(SoftwareUpdates).start();

/** Help with the choice of the AI until the setup in the browser is finished. */
async function waitForSetup(): Promise<void> {
  const setup = await NestFactory.createApplicationContext(FirstSetupModule, { logger });
  setup.enableShutdownHooks();
  setup.get(AiSetup).start();
  const prisma = setup.get(PrismaService, { strict: false });
  const isFinished = async () => {
    const installation = await readInstallation(prisma).catch(() => null);
    return Boolean(installation?.githubAppId && installation.reviewAi);
  };
  if (!(await isFinished())) {
    logger.log('Waiting for the setup in the browser.');
    do await setTimeout(SETUP_INTERVAL_MS);
    while (!(await isFinished()));
  }
  await setup.close();
}
