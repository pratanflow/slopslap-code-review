import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { ConfigModule } from './config/config.module.js';
import { ReviewModule } from './reviews/review.module.js';
import { AiSetup } from './setup/ai-setup.js';

@Module({ imports: [ConfigModule, DatabaseModule, ReviewModule], providers: [AiSetup] })
export class WorkerModule {}
