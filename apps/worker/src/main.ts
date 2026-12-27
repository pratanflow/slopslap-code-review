import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { JsonLogger, logCrashes } from '@slopslap/backend';
import { AvailabilityChecks } from './operations/availability-checks.js';
import { SummaryUpdates } from './reports/summary-updates.js';
import { WorkerModule } from './worker.module.js';

// A standalone application context: NestJS modules and lifecycle hooks
// without an HTTP server.
const logger = new JsonLogger('worker');
logCrashes(logger);
const app = await NestFactory.createApplicationContext(WorkerModule, { logger });
app.enableShutdownHooks();
app.get(SummaryUpdates).start();
app.get(AvailabilityChecks).start();
