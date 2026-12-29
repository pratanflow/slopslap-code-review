import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  type CoverageGap,
  describeGap,
  type Finding,
  type FindingRating,
  groupFindings,
  type Prisma,
  PrismaService,
  type PullRequest,
  type Review,
  type ReviewStatus,
} from '@slopslap/backend';
import { type DismissalWithAuthor, presentDismissal, WITH_AUTHOR } from './dismissals.js';
import { WITH_REPORT } from './published.js';
import { presentFeedback } from './ratings.js';

const PAGE_SIZE = 50;

/** The claim as the worker saved it. */
interface SavedClaim {
  location: { path: string; startLine: number; endLine: number };
  category: string;
  severity?: string;
  claim: string;
  trigger?: string;
  consequence: string;
  openQuestion: string | null;
}

/** Without the picture and the video, which have an address of their own. */
const RECORDING_TEXT = {
  select: { isReproduced: true, checks: true, script: true, stubs: true },
} satisfies Prisma.FindingRecordingDefaultArgs;

type RatedFinding = Finding & {
  ratings: FindingRating[];
  dismissal: DismissalWithAuthor | null;
  recording: Prisma.FindingRecordingGetPayload<typeof RECORDING_TEXT> | null;
};
type ListedReview = Review & { pullRequest: PullRequest };

/** Reads reviews for the dashboard. The caller has checked access to the repository. */
@Injectable()
export class Reports {
  constructor(private readonly prisma: PrismaService) {}

  async list(repositoryId: string, after: unknown) {
    const where = { pullRequest: { repositoryId } };
    if (after !== undefined) {
      // Check it, so an ID from another repository reveals nothing.
      const last = typeof after === 'string' && (await this.prisma.review.findFirst({ where: { ...where, id: after } }));
      if (!last) throw new BadRequestException('The review to continue after was not found.');
    }
    const found = await this.prisma.review.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(after !== undefined && { cursor: { id: after as string }, skip: 1 }),
      // One more than a page, to learn whether there are others.
      take: PAGE_SIZE + 1,
      include: {
        pullRequest: true,
        bundles: { select: { findings: { select: { kind: true, outcome: true, dismissal: true } } } },
      },
    });
    const page = found.slice(0, PAGE_SIZE);
    const current = await this.findCurrent(page);
    return {
      reviews: page.map(({ bundles, ...review }) => {
        const { defects, advisories, unresolved, dismissed } = groupFindings(bundles.flatMap(({ findings }) => findings));
        const counts = {
          defects: defects.length,
          advisories: advisories.length,
          unresolved: unresolved.length,
          dismissed: dismissed.length,
        };
        // Without a report, zero would look like a clean result.
        return { ...present(review, current), counts: hasReport(review) ? counts : null };
      }),
      hasMore: found.length > PAGE_SIZE,
    };
  }

  async show(repositoryId: string, reviewId: string, userId: string) {
    const review = await this.prisma.review.findFirst({
      where: { id: reviewId, pullRequest: { repositoryId } },
      include: {
        pullRequest: true,
        bundles: {
          orderBy: { createdAt: 'asc' },
          include: { findings: { orderBy: { position: 'asc' }, include: { ratings: true, dismissal: WITH_AUTHOR, recording: RECORDING_TEXT } } },
        },
      },
    });
    // The same reply as for a repository that the user may not see.
    if (!review) throw new NotFoundException();

    const { defects, advisories, unresolved, dismissed } = groupFindings(review.bundles.flatMap(({ findings }) => findings));
    const presentOne = (finding: RatedFinding) => presentFinding(finding, userId);
    const report = {
      filesTotal: review.filesTotal,
      filesReviewed: review.filesReviewed,
      gaps: ((review.gaps ?? []) as unknown as CoverageGap[]).map(describeGap),
      defects: defects.map(presentOne),
      advisories: advisories.map(presentOne),
      unresolved: unresolved.map(presentOne),
      /** Findings of any kind that no longer count. */
      dismissed: dismissed.map(presentOne),
    };
    return {
      ...present(review, await this.findCurrent([review])),
      report: hasReport(review) ? report : null,
    };
  }

  async readRecording(repositoryId: string, findingId: string, part: 'image' | 'video'): Promise<Buffer> {
    const recording = await this.prisma.findingRecording.findFirst({
      where: { findingId, finding: { bundle: { review: { pullRequest: { repositoryId } } } } },
      select: { image: part === 'image', video: part === 'video' },
    });
    if (!recording) throw new NotFoundException();
    return Buffer.from(recording[part]);
  }

  /** Find the confirmed defects that nobody dismissed in the current reports of these repositories. */
  async findActiveDefects(repositoryIds: string[]): Promise<{ severity?: string }[]> {
    const current = await this.findCurrentWhere({ repositoryId: { in: repositoryIds } });
    const findings = await this.prisma.finding.findMany({
      where: { bundle: { reviewId: { in: [...current] } } },
      select: { kind: true, outcome: true, dismissal: true, candidate: true },
    });
    return groupFindings(findings).defects.map(({ candidate }) => candidate as unknown as SavedClaim);
  }

  private findCurrent(reviews: ListedReview[]): Promise<Set<string>> {
    return this.findCurrentWhere({ id: { in: reviews.map(({ pullRequestId }) => pullRequestId) } });
  }

  /**
   * Find the reviews that describe their pull requests as they are now: the last report, if it is about the revision
   * that was scheduled last. A pull request that needs no reviews, such as a closed one, has none.
   */
  private async findCurrentWhere(where: Prisma.PullRequestWhereInput): Promise<Set<string>> {
    const pullRequests = await this.prisma.pullRequest.findMany({
      where: { ...where, scheduledSha: { not: null } },
      select: {
        scheduledSha: true,
        reviews: {
          where: WITH_REPORT,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { id: true, headSha: true },
        },
      },
    });
    return new Set(
      pullRequests.flatMap(({ scheduledSha, reviews }) =>
        reviews.filter(({ headSha }) => headSha === scheduledSha).map(({ id }) => id),
      ),
    );
  }
}

function hasReport({ status, filesTotal }: Review): boolean {
  return filesTotal !== null && WITH_REPORT.status.in.some((finished) => finished === status);
}

// Name every field that leaves the API. Costs, models, and prompts stay internal (FR-DASH-004).

function present(review: ListedReview, current: Set<string>) {
  const { id, pullRequest, headSha, status, createdAt, finishedAt, analyzedAt } = review;
  return {
    id,
    pullRequest: pullRequest.number,
    headSha,
    status,
    /** The result exists, and only waits until GitHub accepts it. */
    isPublishing: analyzedAt !== null && (status === 'queued' || status === 'running'),
    isCurrent: current.has(id),
    createdAt,
    finishedAt,
  };
}

function presentFinding(finding: RatedFinding, userId: string) {
  const { id, kind, candidate, outcome, evidence, question, ratings, dismissal, recording } = finding;
  const { location, category, severity, claim, trigger, consequence, openQuestion } = candidate as unknown as SavedClaim;
  return {
    id,
    kind,
    category,
    severity: severity ?? null,
    location,
    claim,
    trigger: trigger ?? null,
    consequence,
    evidence: evidence ?? [],
    /** What a person must find out, if the checks could not decide. */
    question: outcome === 'unresolved' ? (question ?? openQuestion) : null,
    feedback: presentFeedback(ratings, userId),
    dismissal: presentDismissal(dismissal),
    recording,
  };
}
