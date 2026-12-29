'use client';

import { useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import ProfileDropdown from '@/components/kokonutui/profile-dropdown';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { type SignedInUser, signOut } from '@/lib/session';

interface Props {
  apiUrl: string;
  /** Undefined while the session check runs. */
  user?: SignedInUser | null;
}

/** The top of the setup, which has only one way and so shows no other pages. */
export function SiteHeader({ apiUrl, user }: Props) {
  const [hasFailed, setHasFailed] = useState(false);

  async function handleSignOut() {
    setHasFailed(false);
    try {
      await signOut(apiUrl);
      // Load a new page, so nothing from the ended session stays in this one.
      window.location.assign('/');
    } catch {
      setHasFailed(true);
    }
  }

  return (
    <header>
      <div className="flex h-14 items-center justify-between gap-2 border-b border-zinc-200 px-4 sm:px-6">
        <a
          href="/"
          className="flex items-center gap-2 rounded font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
        >
          <Logo className="size-6" />
          Slopslap
        </a>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          {user && <ProfileDropdown name={user.name} onSignOut={() => void handleSignOut()} />}
        </div>
      </div>
      {hasFailed && (
        <InlineAlert role="alert" tone="error" title="Sign-out failed" className="mx-auto mt-6 max-w-2xl">
          You are still signed in. Try again.
        </InlineAlert>
      )}
    </header>
  );
}
