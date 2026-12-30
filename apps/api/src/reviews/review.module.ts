import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DatabaseModule, REVIEW_QUEUE } from '@slopslap/backend';
import { AccessModule } from '../access/access.module.js';
import { AuthModule } from '../auth/auth.module.js';
import type { Config } from '../config/config.js';
import { CONFIG } from '../config/config.module.js';
import { ChangeRecordingController } from './change-recording.controller.js';
import { ChangeRecordings } from './change-recordings.js';
import { DismissalController } from './dismissal.controller.js';
import { Dismissals } from './dismissals.js';
import { DueReviews } from './due-reviews.js';
import { ManualReviews } from './manual-reviews.js';
import { OverviewController } from './overview.controller.js';
import { Overview } from './overview.js';
import { RatingController } from './rating.controller.js';
import { PullRequestChecks } from './pull-request-checks.js';
import { Ratings } from './ratings.js';
import { RecordingController } from './recording.controller.js';
import { ReviewLoop } from './review-loop.js';
import { ReportController } from './report.controller.js';
import { Reports } from './reports.js';
import { ReviewController } from './review.controller.js';
import { ReviewOutbox } from './review-outbox.js';
import { ReviewRecovery } from './review-recovery.js';
import { ReviewSchedule } from './review-schedule.js';

@Module({
  imports: [
    AccessModule,
    AuthModule,
    DatabaseModule,
    BullModule.registerQueueAsync({
      name: REVIEW_QUEUE,
      inject: [CONFIG],
      useFactory: (config: Config) => ({
        // Fail at once while Redis is down. The outbox keeps the work and tries again.
        connection: { url: config.redisUrl, enableOfflineQueue: false },
        // Finished jobs are only for monitoring. PostgreSQL holds the results.
        defaultJobOptions: { removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 } },
      }),
    }),
  ],
  controllers: [ReviewController, ReportController, RatingController, DismissalController, RecordingController, ChangeRecordingController, OverviewController],
  providers: [ReviewSchedule, PullRequestChecks, DueReviews, ManualReviews, ReviewRecovery, ReviewOutbox, ReviewLoop, Reports, Ratings, Dismissals, ChangeRecordings, Overview],
  exports: [ReviewSchedule],
})
export class ReviewModule {}
