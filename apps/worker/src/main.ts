import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module.js';

// A standalone application context: NestJS modules and lifecycle hooks
// without an HTTP server.
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();
