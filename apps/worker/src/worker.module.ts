import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { ReviewModule } from './reviews/review.module.js';

@Module({ imports: [ConfigModule, ReviewModule] })
export class WorkerModule {}
