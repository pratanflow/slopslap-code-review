'use client';

import { SignInButton } from '@/components/sign-in-button';
import { describeError, SignedOutError } from '@/lib/request';

interface Props {
  apiUrl: string;
  /** What is loading, such as "the report". */
  subject: string;
  isLoaded: boolean;
  error: unknown;
}

/** Tells the user that a page is loading, cannot load, or shows data that may be out of date. */
export function LoadStatus({ apiUrl, subject, isLoaded, error }: Props) {
  return (
    <>
      {/* The live region stays on the page while empty, because screen readers announce only changes to it. */}
      <div aria-live="polite">
        {!isLoaded && !error && <p className="mt-6 text-neutral-600">Loading {subject}…</p>}
      </div>
      {error !== undefined && (
        <div role="alert" className="mt-6 flex flex-col items-start gap-3 rounded-lg border p-4 text-sm">
          <p>{error instanceof SignedOutError ? 'Sign in to see this page.' : describeError(error)}</p>
          {isLoaded && <p>What you see here may be out of date. Slopslap keeps trying.</p>}
          {error instanceof SignedOutError && (
            <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.href} />
          )}
        </div>
      )}
    </>
  );
}
