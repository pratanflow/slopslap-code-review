import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { ConfigModule } from './config/config.module.js';
import { ReviewModule } from './reviews/review.module.js';
import { AiSetup } from './setup/ai-setup.js';
import { SoftwareUpdates } from './setup/software-updates.js';

@Module({ imports: [ConfigModule, DatabaseModule, ReviewModule], providers: [AiSetup, SoftwareUpdates] })
export class WorkerModule {}
