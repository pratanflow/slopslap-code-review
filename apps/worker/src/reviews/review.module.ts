import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { type BackendConfig, CONFIG, DatabaseModule, GitHubApp, REVIEW_QUEUE } from '@slopslap/backend';
import { ReviewInputReader } from '../context/review-input-reader.js';
import { AvailabilityChecks } from '../operations/availability-checks.js';
import { InlinePublisher } from '../reports/inline-publisher.js';
import { SummaryPublisher } from '../reports/summary-publisher.js';
import { SummaryUpdates } from '../reports/summary-updates.js';
import { ChangeRecordings } from '../recordings/change-recordings.js';
import { ReviewExecution } from './review-execution.js';
import { ReviewProcessor } from './review-processor.js';
import { ReviewRunner } from './review-runner.js';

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
    ReviewRunner,
    SummaryPublisher,
    SummaryUpdates,
    InlinePublisher,
    AvailabilityChecks,
    ChangeRecordings,
  ],
})
export class ReviewModule {}
