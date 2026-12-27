import { Controller, Get, Header, Param, Query, Req, UseGuards } from '@nestjs/common';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from '../access/repository.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { Reports } from './reports.js';

/** Shows reviews and their reports to everyone who may read the repository's Slopslap data (FR-DASH-002). */
@Controller('repositories/:repositoryId/reviews')
@UseGuards(SessionGuard, RepositoryGuard)
@RequirePermission('read')
export class ReportController {
  constructor(private readonly reports: Reports) {}

  /** List the reviews, newest first. Send the ID of the last one as "after" to continue. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() { repository, permission }: RepositoryRequest, @Query('after') after?: unknown) {
    const { owner, name } = repository;
    return { repository: { owner, name, permission }, ...(await this.reports.list(repository.id, after)) };
  }

  @Get(':reviewId')
  @Header('Cache-Control', 'no-store')
  async show(@Req() { repository, permission, user }: RepositoryRequest, @Param('reviewId') reviewId: string) {
    const { owner, name } = repository;
    return { repository: { owner, name, permission }, ...(await this.reports.show(repository.id, reviewId, user.id)) };
  }
}
