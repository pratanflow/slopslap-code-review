import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { WebhookEvents } from './webhook-events.js';
import { WebhookController } from './webhook.controller.js';

@Module({
  imports: [AccessModule, DatabaseModule],
  controllers: [WebhookController],
  providers: [WebhookEvents],
})
export class WebhookModule {}
