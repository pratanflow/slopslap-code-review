import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { ConfigModule } from './config/config.module.js';
import { ReviewModule } from './reviews/review.module.js';
import { AiSetup } from './setup/ai-setup.js';
import { MachineTasks } from './setup/machine-tasks.js';
import { SoftwareUpdates } from './setup/software-updates.js';

@Module({ imports: [ConfigModule, DatabaseModule, ReviewModule], providers: [AiSetup, MachineTasks, SoftwareUpdates] })
export class WorkerModule {}
