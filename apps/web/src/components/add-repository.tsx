'use client';

import { useRouter } from 'next/navigation';
import { Panel } from '@/components/kokonutui/ai-test-results';
import { LoadStatus } from '@/components/load-status';
import { RepositoryPicker } from '@/components/repository-picker';
import { useWorkspace } from '@/components/workspace';
import { SignedOutError } from '@/lib/request';

export function AddRepository() {
  const { apiUrl, user, hasSessionFailed, overview, overviewError, refreshOverview } = useWorkspace();
  const router = useRouter();
  const error =
    user === null && !hasSessionFailed
      ? new SignedOutError('Sign in to see this page.')
      : hasSessionFailed
        ? new Error()
        : overviewError;
  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-semibold tracking-tight">Add repository</h1>
      <p className="mt-1 mb-6 text-zinc-600">Slopslap reviews the pull requests of the repositories that you choose.</p>
      <LoadStatus apiUrl={apiUrl} subject="your repositories" isLoaded={overview !== undefined} error={error} />
      {user && overview && (
        <Panel className="p-5">
          <RepositoryPicker
            apiUrl={apiUrl}
            isOperator={user.isOperator}
            isFirst={overview.repositories.length === 0}
            connected={overview.repositories}
            onConnected={() => {
              refreshOverview();
              router.push('/');
            }}
          />
        </Panel>
      )}
    </div>
  );
}
