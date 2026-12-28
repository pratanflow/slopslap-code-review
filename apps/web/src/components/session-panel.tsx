'use client';

import { useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { RepositoryPanel } from '@/components/repository-panel';
import { SignInHero } from '@/components/sign-in-hero';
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
        <main>
          <SignInHero apiUrl={apiUrl} message={message} />
        </main>
      ) : (
        <main className="mx-auto w-full max-w-4xl px-4 pt-8 pb-20">
          {message && <InlineAlert role="alert" tone="error" title={message} className="mb-6" />}
          {user ? (
            <RepositoryPanel apiUrl={apiUrl} />
          ) : (
            <Loader size="sm" title="Checking your session…" className="min-h-80" />
          )}
        </main>
      )}
    </>
  );
}
