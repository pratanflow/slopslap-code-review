import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard.js';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from './repository.guard.js';

@Controller('repositories/:repositoryId')
@UseGuards(SessionGuard, RepositoryGuard)
export class RepositoryController {
  @Get()
  @RequirePermission('read')
  @Header('Cache-Control', 'no-store')
  show(@Req() { repository }: RepositoryRequest) {
    const { id, owner, name } = repository;
    return { id, owner, name };
  }
}
