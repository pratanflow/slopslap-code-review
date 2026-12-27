import { Injectable, NotFoundException } from '@nestjs/common';
import { type FindingRating, PrismaService } from '@slopslap/backend';
import { IN_REPORT, WITH_REPORT } from './published.js';

export type Rating = Pick<FindingRating, 'verdict' | 'flags' | 'note'>;

/** Keeps what users think of findings. The caller has checked access to the repository. */
@Injectable()
export class Ratings {
  constructor(private readonly prisma: PrismaService) {}

  /** Save the only rating of this user. It replaces an earlier one. */
  async save(repositoryId: string, findingId: string, userId: string, rating: Rating) {
    await this.requireFinding(repositoryId, findingId);
    await this.prisma.findingRating.upsert({
      where: { findingId_userId: { findingId, userId } },
      create: { findingId, userId, ...rating },
      update: rating,
    });
    return this.show(findingId, userId);
  }

  async withdraw(repositoryId: string, findingId: string, userId: string) {
    await this.requireFinding(repositoryId, findingId);
    await this.prisma.findingRating.deleteMany({ where: { findingId, userId } });
    return this.show(findingId, userId);
  }

  private async show(findingId: string, userId: string) {
    return presentFeedback(await this.prisma.findingRating.findMany({ where: { findingId } }), userId);
  }

  /** Accept only findings that a report shows, so a reply never reveals that a hidden one exists. */
  private async requireFinding(repositoryId: string, id: string): Promise<void> {
    const found = await this.prisma.finding.findFirst({
      where: {
        id,
        ...IN_REPORT,
        bundle: { review: { ...WITH_REPORT, pullRequest: { repositoryId } } },
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException();
  }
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
