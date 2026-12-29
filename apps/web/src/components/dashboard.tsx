'use client';

import { Plus } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AddRepository } from '@/components/add-repository';
import { Panel } from '@/components/kokonutui/ai-test-results';
import InlineAlert from '@/components/kokonutui/inline-alert';
import { LoadStatus } from '@/components/load-status';
import { OverviewView } from '@/components/overview-view';
import { RepositoryTable } from '@/components/repository-table';
import { ReviewTable } from '@/components/review-table';
import { CardsSkeleton } from '@/components/skeletons';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/components/workspace';
import { fullName } from '@/lib/repositories';

/** First how things are, then what happened last, then where to go on. */
export function Dashboard() {
  const { apiUrl, overview, overviewError } = useWorkspace();
  // The first repository is the only useful next step.
  if (overview?.repositories.length === 0 && !overview.incomplete) return <AddRepository />;
  const names = new Map(overview?.repositories.map((repository) => [repository.id, fullName(repository)]));
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="mt-1 text-sm text-zinc-600">What Slopslap found in your repositories, and what it does now.</p>
        </div>
        <Button asChild>
          <Link href="/repositories/new">
            <Plus aria-hidden /> Add repository
          </Link>
        </Button>
      </div>
      {(!overview || overviewError !== undefined) && (
        <LoadStatus
          apiUrl={apiUrl}
          subject="your repositories"
          isLoaded={overview !== undefined}
          error={overviewError}
          skeleton={<CardsSkeleton />}
        />
      )}
      {overview?.incomplete && (
        <InlineAlert tone="warning" title="Some repositories may be missing">
          GitHub could not confirm access to every repository, so the numbers may be too low. Reload the page to try again.
          If that does not help, sign out and sign in again.
        </InlineAlert>
      )}
      {overview && (
        <>
          <OverviewView overview={overview} />
          <Section title="Recent reviews" id="recent">
            {overview.recentReviews.length > 0 ? (
              <ReviewTable reviews={overview.recentReviews} nameOf={(repositoryId) => names.get(repositoryId)} />
            ) : (
              <Panel className="p-4 text-sm text-zinc-600">
                Nothing yet. Slopslap reviews a pull request when it is opened or gets new commits. To review one now, open its
                repository.
              </Panel>
            )}
          </Section>
          <Section title="Repositories" id="repositories">
            <RepositoryTable repositories={overview.repositories} tokenUsage={overview.tokenUsage} />
          </Section>
        </>
      )}
    </div>
  );
}

function Section({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-3 text-[15px] font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}
