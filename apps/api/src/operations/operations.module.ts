import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { AlertLoop } from './alert-loop.js';
import { AlertMailer } from './alert-mailer.js';
import { AlertsController } from './alerts.controller.js';
import { Alerts } from './alerts.js';
import { Availability } from './availability.js';
import { MetricDays } from './metric-days.js';
import { MetricsController } from './metrics.controller.js';
import { PullRequestMetrics } from './pull-request-metrics.js';
import { TraceController } from './trace.controller.js';

@Module({
  imports: [DatabaseModule],
  controllers: [TraceController, MetricsController, AlertsController],
  providers: [MetricDays, PullRequestMetrics, Availability, Alerts, AlertMailer, AlertLoop],
})
export class OperationsModule {}
