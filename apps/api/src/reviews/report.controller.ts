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
  list(@Req() { repository }: RepositoryRequest, @Query('after') after?: unknown) {
    return this.reports.list(repository.id, after);
  }

  @Get(':reviewId')
  @Header('Cache-Control', 'no-store')
  show(@Req() { repository }: RepositoryRequest, @Param('reviewId') reviewId: string) {
    return this.reports.show(repository.id, reviewId);
  }
}
