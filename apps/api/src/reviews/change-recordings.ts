import { Injectable, NotFoundException } from '@nestjs/common';
import { type Prisma, PrismaService } from '@slopslap/backend';
import { WITH_REPORT } from './published.js';

/** Without the picture and the video, which have an address of their own. */
export const CHANGE_RECORDING_TEXT = {
  omit: { image: true, video: true, basis: true, browser: true },
} satisfies Prisma.ChangeRecordingDefaultArgs;
type ChangeRecordingText = Prisma.ChangeRecordingGetPayload<typeof CHANGE_RECORDING_TEXT>;

/** Videos of what a pull request does, for people who ask for them (FR-VERIFY-004). The caller has checked access. */
@Injectable()
export class ChangeRecordings {
  constructor(private readonly prisma: PrismaService) {}

  /** Ask a worker for a video. One that is being made, or that shows no problem, stays, because a new one costs something. */
  async request(repositoryId: string, reviewId: string) {
    const review = await this.prisma.review.findFirst({
      where: { id: reviewId, ...WITH_REPORT, pullRequest: { repositoryId } },
      select: { id: true },
    });
    if (!review) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.changeRecording.createMany({ data: { reviewId }, skipDuplicates: true });
      if (count > 0) return;
      const existing = await tx.changeRecording.findUnique({ where: { reviewId }, ...CHANGE_RECORDING_TEXT });
      if (!existing?.finishedAt || !isWorthRepeating(existing)) return;
      // The time makes sure that two people who ask at once get one new video.
      const { count: deleted } = await tx.changeRecording.deleteMany({ where: { reviewId, finishedAt: existing.finishedAt } });
      if (deleted > 0) await tx.changeRecording.create({ data: { reviewId } });
    });
    return { recording: presentChangeRecording(await this.prisma.changeRecording.findUnique({ where: { reviewId }, ...CHANGE_RECORDING_TEXT })) };
  }

  async read(repositoryId: string, reviewId: string, part: 'image' | 'video'): Promise<Buffer> {
    const found = await this.prisma.changeRecording.findFirst({
      where: { reviewId, review: { ...WITH_REPORT, pullRequest: { repositoryId } } },
      select: { image: part === 'image', video: part === 'video' },
    });
    const content = found?.[part];
    if (!content) throw new NotFoundException();
    return Buffer.from(content);
  }
}

const readChecks = ({ checks }: ChangeRecordingText) => (checks ?? []) as { isMet: boolean }[];

function isWorthRepeating(recording: ChangeRecordingText): boolean {
  return recording.failure !== null || readChecks(recording).some(({ isMet }) => !isMet);
}

export function presentChangeRecording(recording: ChangeRecordingText | null) {
  if (!recording) return null;
  const { startedAt, finishedAt, failure, reason, title, notShown, script, stubs, isReused } = recording;
  if (!finishedAt) return { status: startedAt ? 'running' : 'waiting' };
  if (failure) return { status: 'failed', failure, reason };
  return { status: 'finished', finishedAt, title, checks: readChecks(recording), notShown, script, stubs, isReused };
}
