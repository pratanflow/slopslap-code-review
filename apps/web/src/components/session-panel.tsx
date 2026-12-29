'use client';

import { Dashboard } from '@/components/dashboard';
import InlineAlert from '@/components/kokonutui/inline-alert';
import Loader from '@/components/kokonutui/loader';
import { Logo } from '@/components/logo';
import { SignInButton } from '@/components/sign-in-button';
import { useWorkspace } from '@/components/workspace';

interface Props {
  apiUrl: string;
  signInFailed: boolean;
}

/** The home page: the dashboard, or the sign-in for visitors. */
export function SessionPanel({ apiUrl, signInFailed }: Props) {
  const { user, hasSessionFailed } = useWorkspace();
  const message = hasSessionFailed
    ? 'Slopslap could not check your session. Try again later.'
    : signInFailed && 'Sign-in did not complete. Try again.';

  if (user === null) {
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-12rem)] w-full max-w-sm flex-col items-center justify-center gap-6 text-center">
        <Logo className="size-14" />
        <h1 className="text-2xl font-semibold tracking-tight">Sign in to Slopslap</h1>
        <SignInButton apiUrl={apiUrl} getReturnUrl={() => window.location.origin} />
        {message && <InlineAlert role="alert" tone="error" title={message} className="text-left" />}
      </div>
    );
  }
  return (
    <>
      {message && <InlineAlert role="alert" tone="error" title={message} className="mb-6" />}
      {user ? <Dashboard /> : <Loader size="sm" title="Checking your session…" className="min-h-80" />}
    </>
  );
}
