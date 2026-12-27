'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { startSignIn } from '@/lib/session';

interface Props {
  apiUrl: string;
  /** Return the page to open after the sign-in. */
  getReturnUrl: () => string;
}

export function SignInButton({ apiUrl, getReturnUrl }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Going back from GitHub can restore this page as it was, with the button still disabled.
  useEffect(() => {
    const enable = (event: PageTransitionEvent) => event.persisted && setBusy(false);
    window.addEventListener('pageshow', enable);
    return () => window.removeEventListener('pageshow', enable);
  }, []);

  // Keeps the button disabled after success, because a second click would start another sign-in.
  async function handleClick() {
    setBusy(true);
    setError('');
    try {
      window.location.assign(await startSignIn(apiUrl, getReturnUrl()));
    } catch {
      setError('Sign-in could not start. Try again.');
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="lg" className="h-11 px-6" onClick={handleClick} disabled={busy}>
        Sign in with GitHub
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
