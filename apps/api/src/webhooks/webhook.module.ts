import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { WebhookController } from './webhook.controller.js';

@Module({
  imports: [DatabaseModule],
  controllers: [WebhookController],
})
export class WebhookModule {}
