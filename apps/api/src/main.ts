import 'reflect-metadata';
import { JsonLogger, logCrashes } from '@slopslap/backend';
import { runApi } from './run-api.js';

const logger = new JsonLogger('api');
logCrashes(logger);
await runApi(process.env, logger);
