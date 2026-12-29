'use client';

import { useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { RepositoryPanel } from '@/components/repository-panel';
import { Logo } from '@/components/logo';
import { SignInButton } from '@/components/sign-in-button';
import { SiteHeader } from '@/components/site-header';
import { fetchUser, type SignedInUser } from '@/lib/session';
import { fetchSetup, isFinished } from '@/lib/setup';

interface Props {
  apiUrl: string;
  signInFailed: boolean;
}

export function SessionPanel({ apiUrl, signInFailed }: Props) {
  // undefined means that the session check has not finished.
  const [user, setUser] = useState<SignedInUser | null>();
  const [message, setMessage] = useState(signInFailed ? 'Sign-in did not complete. Try again.' : '');

  useEffect(() => {
    async function start() {
      if (isFinished(await fetchSetup(apiUrl))) setUser(await fetchUser(apiUrl));
      else window.location.replace('/setup');
    }
    start().catch(() => {
      setUser(null);
      setMessage('Slopslap could not check your session. Try again later.');
    });
  }, [apiUrl]);

  return (
    <>
      <SiteHeader apiUrl={apiUrl} user={user} />
      {user === null ? (
        <main className="mx-auto flex min-h-[calc(100dvh-8rem)] w-full max-w-sm flex-col items-center justify-center gap-6 px-4 pb-20 text-center">
          <Logo className="size-14" />
          <h1 className="text-2xl font-semibold tracking-tight">Sign in to Slopslap</h1>
          <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.origin} />
          {message && <InlineAlert role="alert" tone="error" title={message} className="text-left" />}
        </main>
      ) : (
        <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
          {message && <InlineAlert role="alert" tone="error" title={message} className="mb-6" />}
          {user ? (
            <RepositoryPanel apiUrl={apiUrl} isOperator={user.isOperator} />
          ) : (
            <Loader size="sm" title="Checking your session…" className="min-h-80" />
          )}
        </main>
      )}
    </>
  );
}
