import { Body, Controller, Delete, Param, Put, Req, UseGuards } from '@nestjs/common';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from '../access/repository.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { Dismissals } from './dismissals.js';
import { parseNote } from './ratings.js';

/** Lets users with write access dismiss a finding as intended behavior, and reverse that (FR-FEEDBACK-002). */
@Controller('repositories/:repositoryId/findings/:findingId/dismissal')
@UseGuards(SessionGuard, RepositoryGuard)
@RequirePermission('write')
export class DismissalController {
  constructor(private readonly dismissals: Dismissals) {}

  @Put()
  dismiss(
    @Req() { repository, user }: RepositoryRequest,
    @Param('findingId') findingId: string,
    @Body() body?: { note?: unknown },
  ) {
    return this.dismissals.dismiss(repository.id, findingId, user.id, parseNote(body?.note));
  }

  @Delete()
  restore(@Req() { repository }: RepositoryRequest, @Param('findingId') findingId: string) {
    return this.dismissals.restore(repository.id, findingId);
  }
}
