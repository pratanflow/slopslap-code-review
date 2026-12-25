import { Module } from '@nestjs/common';
import { AccessModule } from './access/access.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { WebhookModule } from './webhooks/webhook.module.js';

@Module({
  imports: [ConfigModule, DatabaseModule, AuthModule, AccessModule, WebhookModule],
  controllers: [HealthController],
})
export class AppModule {}
