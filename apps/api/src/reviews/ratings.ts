import { BadRequestException, Injectable } from '@nestjs/common';
import { type FindingRating, PrismaService } from '@slopslap/backend';
import { requireFinding } from './published.js';

const MAX_NOTE_LENGTH = 1000;

export type Rating = Pick<FindingRating, 'verdict' | 'flags' | 'note'>;

/** Keeps what users think of findings. The caller has checked access to the repository. */
@Injectable()
export class Ratings {
  constructor(private readonly prisma: PrismaService) {}

  /** Save the only rating of this user. It replaces an earlier one. */
  async save(repositoryId: string, findingId: string, userId: string, rating: Rating) {
    await requireFinding(this.prisma, repositoryId, findingId);
    await this.prisma.findingRating.upsert({
      where: { findingId_userId: { findingId, userId } },
      create: { findingId, userId, ...rating },
      update: rating,
    });
    return this.show(findingId, userId);
  }

  async withdraw(repositoryId: string, findingId: string, userId: string) {
    await requireFinding(this.prisma, repositoryId, findingId);
    await this.prisma.findingRating.deleteMany({ where: { findingId, userId } });
    return this.show(findingId, userId);
  }

  private async show(findingId: string, userId: string) {
    return presentFeedback(await this.prisma.findingRating.findMany({ where: { findingId } }), userId);
  }
}

/** Read an optional explanation from a request. */
export function parseNote(note: unknown): string | null {
  if (note === undefined || note === null) return null;
  // PostgreSQL cannot store the character 0.
  if (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH || note.includes('\0')) {
    throw new BadRequestException(`The note must be a text of at most ${MAX_NOTE_LENGTH} characters.`);
  }
  return note.trim() || null;
}

/** Show how many users chose each answer, and only the user's own rating in full. */
export function presentFeedback(ratings: FindingRating[], userId: string) {
  const count = (verdict: FindingRating['verdict']) => ratings.filter((rating) => rating.verdict === verdict).length;
  const own = ratings.find((rating) => rating.userId === userId);
  return {
    correct: count('correct'),
    incorrect: count('incorrect'),
    unsure: count('unsure'),
    own: own ? { verdict: own.verdict, flags: own.flags, note: own.note } : null,
  };
}
