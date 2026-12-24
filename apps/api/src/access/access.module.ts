import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { GitHubApp } from '../github/github-app.js';
import { RepositoryAccess } from './repository-access.js';
import { RepositoryController } from './repository.controller.js';
import { RepositoryGuard } from './repository.guard.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [RepositoryController],
  providers: [GitHubApp, RepositoryAccess, RepositoryGuard],
  exports: [RepositoryAccess, RepositoryGuard],
})
export class AccessModule {}
