import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { MetricDays } from './metric-days.js';
import { MetricsController } from './metrics.controller.js';
import { PullRequestMetrics } from './pull-request-metrics.js';
import { TraceController } from './trace.controller.js';

@Module({
  imports: [DatabaseModule],
  controllers: [TraceController, MetricsController],
  providers: [MetricDays, PullRequestMetrics],
})
export class OperationsModule {}
