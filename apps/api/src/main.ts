import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import type { Config } from './config/config.js';
import { CONFIG } from './config/config.module.js';
import { configureApp } from './configure-app.js';
import { ReviewLoop } from './reviews/review-loop.js';

const app = await NestFactory.create(AppModule);
configureApp(app);
app.enableShutdownHooks();

const config = app.get<Config>(CONFIG);
await app.listen(config.port);
// Started here and not by a lifecycle hook, so tests can run each step themselves.
app.get(ReviewLoop).start();
