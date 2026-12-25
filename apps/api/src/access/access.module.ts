import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { GitHubApp } from '../github/github-app.js';
import { ExpiredRepositories } from './expired-repositories.js';
import { GitHubUnavailableFilter } from './github-unavailable.filter.js';
import { RepositoryAccess } from './repository-access.js';
import { RepositoryConnections } from './repository-connections.js';
import { RepositoryController } from './repository.controller.js';
import { RepositoryGuard } from './repository.guard.js';

@Module({
  imports: [AuthModule, DatabaseModule],
  controllers: [RepositoryController],
  providers: [
    ExpiredRepositories,
    GitHubApp,
    RepositoryAccess,
    RepositoryConnections,
    RepositoryGuard,
    // Applies to every route in the API.
    { provide: APP_FILTER, useClass: GitHubUnavailableFilter },
  ],
  exports: [GitHubApp, RepositoryAccess, RepositoryGuard],
})
export class AccessModule {}
