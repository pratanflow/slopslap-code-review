import {
  BadRequestException,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { GitHubApp } from '@slopslap/backend';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from '../access/repository.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ManualReviews } from './manual-reviews.js';

/** The largest value that the database column holds. */
const MAX_NUMBER = 2 ** 31 - 1;

@Controller('repositories/:repositoryId/pull-requests')
@UseGuards(SessionGuard, RepositoryGuard)
@RequirePermission('write')
export class ReviewController {
  constructor(
    private readonly github: GitHubApp,
    private readonly manualReviews: ManualReviews,
  ) {}

  /** List the pull requests that can be reviewed. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() { repository }: RepositoryRequest) {
    return { pullRequests: await this.github.listReviewablePullRequests(repository) };
  }

  /** Accept a review without waiting for it to run. */
  @Post(':number/reviews')
  @HttpCode(202)
  async request(@Req() { repository }: RepositoryRequest, @Param('number') value: string) {
    const number = Number(value);
    if (!/^[1-9]\d*$/.test(value) || number > MAX_NUMBER) {
      throw new BadRequestException('The pull request number is not valid.');
    }
    const { review, isNew } = await this.manualReviews.request(repository, number);
    const { id, headSha, status, recoversId } = review;
    return { id, headSha, status, isNew, isRecovery: recoversId !== null };
  }
}
