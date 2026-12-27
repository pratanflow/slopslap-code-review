import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { DatabaseModule, GitHubApp } from '@slopslap/backend';
import { AuthModule } from '../auth/auth.module.js';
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
  exports: [GitHubApp, RepositoryAccess, RepositoryConnections, RepositoryGuard],
})
export class AccessModule {}
