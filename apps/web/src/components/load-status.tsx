'use client';

import type { ReactNode } from 'react';
import { Loading } from '@/components/affectui/skeleton';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { SignInButton } from '@/components/sign-in-button';
import { describeError, SignedOutError } from '@/lib/request';

interface Props {
  apiUrl: string;
  /** What is loading, such as "the report". */
  subject: string;
  isLoaded: boolean;
  error: unknown;
  /** The shape of what is loading. Without it, a spinner shows. */
  skeleton?: ReactNode;
}

/** Tells the user that a page is loading, cannot load, or shows data that may be out of date. */
export function LoadStatus({ apiUrl, subject, isLoaded, error, skeleton }: Props) {
  if (error === undefined) {
    if (isLoaded) return null;
    if (skeleton) return <Loading label={`Loading ${subject}`}>{skeleton}</Loading>;
    return <Loader size="sm" title={`Loading ${subject}…`} className="min-h-80" />;
  }
  const isSignedOut = error instanceof SignedOutError;
  return (
    <InlineAlert
      role="alert"
      tone={isLoaded ? 'warning' : 'error'}
      title={isSignedOut ? 'Sign in to see this page.' : describeError(error)}
      className="mt-6"
      actions={isSignedOut && <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.href} />}
    >
      {isLoaded && 'What you see here may be out of date. Slopslap keeps trying.'}
    </InlineAlert>
  );
}
