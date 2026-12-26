import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { type BackendConfig, CONFIG, DatabaseModule, GitHubApp, REVIEW_QUEUE } from '@slopslap/backend';
import { ReviewInputReader } from '../context/review-input-reader.js';
import { ReviewExecution } from './review-execution.js';
import { ReviewProcessor } from './review-processor.js';
import { ReviewRunner, ScriptedReview } from './review-runner.js';

@Module({
  imports: [
    DatabaseModule,
    BullModule.registerQueueAsync({
      name: REVIEW_QUEUE,
      inject: [CONFIG],
      useFactory: ({ redisUrl }: BackendConfig) => ({ connection: { url: redisUrl } }),
    }),
  ],
  providers: [
    GitHubApp,
    ReviewProcessor,
    ReviewExecution,
    ReviewInputReader,
    { provide: ReviewRunner, useClass: ScriptedReview },
  ],
})
export class ReviewModule {}
