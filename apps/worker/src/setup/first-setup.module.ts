import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { BaseConfigModule } from '../config/config.module.js';
import { AiSetup } from './ai-setup.js';

/** The whole worker until a GitHub App is connected and an AI is chosen. */
@Module({ imports: [BaseConfigModule, DatabaseModule], providers: [AiSetup] })
export class FirstSetupModule {}
