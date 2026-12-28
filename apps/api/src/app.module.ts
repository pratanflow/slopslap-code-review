import { Module } from '@nestjs/common';
import { DatabaseModule } from '@slopslap/backend';
import { AccessModule } from './access/access.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { HealthController } from './health/health.controller.js';
import { Readiness } from './health/readiness.js';
import { AccessDenialModule } from './operations/access-denials.js';
import { OperationsModule } from './operations/operations.module.js';
import { SetupModule } from './setup/setup.module.js';
import { WebhookModule } from './webhooks/webhook.module.js';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    AccessDenialModule,
    AuthModule,
    AccessModule,
    WebhookModule,
    OperationsModule,
    SetupModule,
  ],
  controllers: [HealthController],
  providers: [Readiness],
})
export class AppModule {}
