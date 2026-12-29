import { Controller, Get, HttpCode, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from '../access/repository.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { ChangeRecordings } from './change-recordings.js';
import { sendRecording } from './recording.controller.js';

/** Lets people ask for a video of what a pull request does, and watch it (FR-VERIFY-004). */
@Controller('repositories/:repositoryId/reviews/:reviewId/recording')
@UseGuards(SessionGuard, RepositoryGuard)
export class ChangeRecordingController {
  constructor(private readonly recordings: ChangeRecordings) {}

  /** Accept the request without waiting for the video. It runs code and costs something, so it needs write access. */
  @Post()
  @HttpCode(202)
  @RequirePermission('write')
  request(@Req() { repository }: RepositoryRequest, @Param('reviewId') reviewId: string) {
    return this.recordings.request(repository.id, reviewId);
  }

  @Get(':file')
  @RequirePermission('read')
  async show(
    @Req() request: RepositoryRequest & Request,
    @Res() response: Response,
    @Param('reviewId') reviewId: string,
    @Param('file') name: string,
  ): Promise<void> {
    await sendRecording(request, response, name, (part) => this.recordings.read(request.repository.id, reviewId, part));
  }
}
