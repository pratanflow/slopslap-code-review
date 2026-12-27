import { BadRequestException, Body, Controller, Delete, Param, Put, Req, UseGuards } from '@nestjs/common';
import { RatingFlag, RatingVerdict } from '@slopslap/backend';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from '../access/repository.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { type Rating, Ratings } from './ratings.js';

const MAX_NOTE_LENGTH = 1000;

/** Lets users with write access say whether a finding is correct (FR-FEEDBACK-001). */
@Controller('repositories/:repositoryId/findings/:findingId/rating')
@UseGuards(SessionGuard, RepositoryGuard)
@RequirePermission('write')
export class RatingController {
  constructor(private readonly ratings: Ratings) {}

  @Put()
  save(@Req() { repository, user }: RepositoryRequest, @Param('findingId') findingId: string, @Body() body: unknown) {
    return this.ratings.save(repository.id, findingId, user.id, parseRating(body));
  }

  @Delete()
  withdraw(@Req() { repository, user }: RepositoryRequest, @Param('findingId') findingId: string) {
    return this.ratings.withdraw(repository.id, findingId, user.id);
  }
}

function parseRating(body: unknown): Rating {
  const { verdict = null, flags = [], note = null } = (body ?? {}) as Record<string, unknown>;
  if (verdict !== null && !isOneOf(RatingVerdict, verdict)) {
    throw new BadRequestException(`The verdict must be one of: ${Object.values(RatingVerdict).join(', ')}.`);
  }
  if (!Array.isArray(flags) || !flags.every((flag) => isOneOf(RatingFlag, flag))) {
    throw new BadRequestException(`The flags must be a list of: ${Object.values(RatingFlag).join(', ')}.`);
  }
  // PostgreSQL cannot store the character 0.
  if (note !== null && (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH || note.includes('\0'))) {
    throw new BadRequestException(`The note must be a text of at most ${MAX_NOTE_LENGTH} characters.`);
  }
  if (verdict === null && flags.length === 0) {
    throw new BadRequestException('Send a verdict or a flag. To remove a rating, delete it.');
  }
  return { verdict, flags: [...new Set(flags)], note: note?.trim() || null };
}

function isOneOf<T extends string>(values: Record<string, T>, value: unknown): value is T {
  return Object.values(values).some((one) => one === value);
}
