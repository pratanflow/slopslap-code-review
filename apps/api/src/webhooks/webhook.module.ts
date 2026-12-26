import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { AccessModule } from '../access/access.module.js';
import { ReviewModule } from '../reviews/review.module.js';
import { WebhookEvents } from './webhook-events.js';
import { WebhookController } from './webhook.controller.js';

@Module({
  imports: [AccessModule, DatabaseModule, ReviewModule],
  controllers: [WebhookController],
  providers: [WebhookEvents],
})
export class WebhookModule {}
