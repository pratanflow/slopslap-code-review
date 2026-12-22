import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import type { Config } from './config/config.js';
import { CONFIG } from './config/config.module.js';

const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();

const config = app.get<Config>(CONFIG);
await app.listen(config.port);
