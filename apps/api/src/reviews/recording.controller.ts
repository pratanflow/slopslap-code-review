import { Controller, Get, NotFoundException, Param, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RepositoryGuard, type RepositoryRequest, RequirePermission } from '../access/repository.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { Reports } from './reports.js';

const FILES = {
  'image.png': { part: 'image', type: 'image/png' },
  'video.webm': { part: 'video', type: 'video/webm' },
} as const;

/** Sends the picture and the video of a defect to everyone who may read the report (FR-VERIFY-003). */
@Controller('repositories/:repositoryId/findings/:findingId/recording/:file')
@UseGuards(SessionGuard, RepositoryGuard)
@RequirePermission('read')
export class RecordingController {
  constructor(private readonly reports: Reports) {}

  @Get()
  async show(
    @Req() request: RepositoryRequest & Request,
    @Res() response: Response,
    @Param('findingId') findingId: string,
    @Param('file') name: string,
  ): Promise<void> {
    await sendRecording(request, response, name, (part) => this.reports.readRecording(request.repository.id, findingId, part));
  }
}

/** Send one file of a recording, or a part of it. */
export async function sendRecording(
  request: Request,
  response: Response,
  name: string,
  read: (part: 'image' | 'video') => Promise<Buffer>,
): Promise<void> {
  if (!Object.hasOwn(FILES, name)) throw new NotFoundException();
  const { part, type } = FILES[name as keyof typeof FILES];
  const content = await read(part);
  response.set({
    'Cache-Control': 'no-store',
    'Content-Type': type,
    // The content comes from a program that ran untrusted code, so it must never act as a page.
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Accept-Ranges': 'bytes',
  });
  // Browsers ask for parts of a video to jump to another moment. Safari plays nothing without them.
  const ranges = request.range(content.length);
  if (ranges === -1) {
    response.status(416).set('Content-Range', `bytes */${content.length}`).end();
  } else if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const { start, end } = ranges[0]!;
    response.status(206).set('Content-Range', `bytes ${start}-${end}/${content.length}`);
    response.end(content.subarray(start, end + 1));
  } else {
    response.end(content);
  }
}
