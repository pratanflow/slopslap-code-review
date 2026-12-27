'use client';

import { useEffect, useState } from 'react';
import { RepositoryPanel } from '@/components/repository-panel';
import { SignInButton } from '@/components/sign-in-button';
import { Button } from '@/components/ui/button';
import { fetchUser, signOut, type SignedInUser } from '@/lib/session';

interface Props {
  apiUrl: string;
  signInFailed: boolean;
}

export function SessionPanel({ apiUrl, signInFailed }: Props) {
  // undefined means that the session check has not finished.
  const [user, setUser] = useState<SignedInUser | null>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(signInFailed ? 'Sign-in did not complete. Try again.' : '');

  useEffect(() => {
    fetchUser(apiUrl).then(setUser, () => {
      setUser(null);
      setMessage('Slopslap could not check your session. Try again later.');
    });
  }, [apiUrl]);

  async function run(action: () => Promise<void>, failure: string) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch {
      setMessage(failure);
    }
    setBusy(false);
  }

  const handleSignOut = () =>
    run(async () => {
      await signOut(apiUrl);
      setUser(null);
    }, 'Sign-out failed. You are still signed in. Try again.');

  return (
    <section className="mt-6 flex flex-col items-start gap-3">
      {user === undefined && <p className="text-neutral-600">Checking your session…</p>}
      {user === null && <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.origin} />}
      {user && (
        <>
          <p>Signed in as {user.name}</p>
          <Button variant="outline" onClick={handleSignOut} disabled={busy}>
            Sign out
          </Button>
          <RepositoryPanel apiUrl={apiUrl} />
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
