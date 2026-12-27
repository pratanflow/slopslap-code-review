'use client';

import { GitPullRequest } from 'lucide-react';
import { useEffect, useState } from 'react';
import ActionSearchBar from '@/components/kokonutui/action-search-bar';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/request';
import { describeReview, fetchPullRequests, type PullRequest, requestReview } from '@/lib/reviews';

interface Props {
  apiUrl: string;
  repositoryId: string;
  /** Called when a review was requested. */
  onRequested: () => void;
  onClose: () => void;
}

/** Lets the user choose a pull request and request a review of it. */
export function ReviewRequest({ apiUrl, repositoryId, onRequested, onClose }: Props) {
  // undefined means that the pull requests have not loaded.
  const [pullRequests, setPullRequests] = useState<PullRequest[]>();
  const [selected, setSelected] = useState<PullRequest>();
  const [message, setMessage] = useState('Loading pull requests…');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchPullRequests(apiUrl, repositoryId)
      .then(setPullRequests, (cause) => setError(describeError(cause)))
      .finally(() => setMessage(''));
  }, [apiUrl, repositoryId]);

  async function handleRequest({ number }: PullRequest) {
    setBusy(true);
    setError('');
    setMessage(`Requesting a review of #${number}…`);
    try {
      setMessage(describeReview(number, await requestReview(apiUrl, repositoryId, number)));
      onRequested();
    } catch (cause) {
      setMessage('');
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="group" aria-label="Request a review" className="flex w-full flex-col gap-3 text-sm">
      <p className="text-neutral-600">The review sends the changed code to an AI provider. The result appears below and on the pull request.</p>
      {pullRequests?.length === 0 && <p>There are no open pull requests that are ready for review.</p>}
      {pullRequests && pullRequests.length > 0 && (
        <ActionSearchBar
          className="max-w-none"
          label="Pull request to review"
          placeholder="Search open pull requests…"
          items={pullRequests.map(({ number, title }) => ({
            id: String(number),
            label: `#${number} ${title}`,
            icon: <GitPullRequest className="size-4" />,
          }))}
          onSelect={({ id }) => {
            setSelected(pullRequests.find(({ number }) => String(number) === id));
            setError('');
            setMessage('');
          }}
        />
      )}
      {selected && (
        <p className="break-words">
          Selected:{' '}
          <span className="font-medium">
            #{selected.number} {selected.title}
          </span>
        </p>
      )}
      {/* The live region stays on the page while empty, because screen readers announce only changes to it. */}
      <div aria-live="polite">{message && <p className="text-neutral-600">{message}</p>}</div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        {selected && (
          <Button disabled={busy} onClick={() => void handleRequest(selected)}>
            Request review of #{selected.number}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}
