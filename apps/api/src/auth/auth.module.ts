import { Module } from '@nestjs/common';
import type { Config } from '../config/config.js';
import { CONFIG } from '../config/config.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { PrismaService } from '../database/prisma.service.js';
import { createAuth } from './auth.js';
import { AUTH } from './auth.token.js';
import { MeController } from './me.controller.js';
import { SessionGuard } from './session.guard.js';

@Module({
  imports: [DatabaseModule],
  controllers: [MeController],
  providers: [
    {
      provide: AUTH,
      inject: [CONFIG, PrismaService],
      useFactory: (config: Config, prisma: PrismaService) => createAuth(config, prisma),
    },
    SessionGuard,
  ],
  exports: [AUTH, SessionGuard],
})
export class AuthModule {}
