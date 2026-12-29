'use client';

import { Activity, FolderGit2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import ProfileDropdown from '@/components/kokonutui/profile-dropdown';
import { UpdateBanner } from '@/components/update-banner';
import { fetchUser, signOut, type SignedInUser } from '@/lib/session';

interface Props {
  apiUrl: string;
  /** Undefined while the session check runs. */
  user?: SignedInUser | null;
}

/** The product name and the account menu. */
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
    <header className="mx-auto w-full max-w-4xl px-4 pt-4">
      <div className="flex h-12 items-center justify-between gap-4">
        <Link
          href="/"
          className="flex items-center gap-2 rounded-lg text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
        >
          <span aria-hidden className="size-4 rounded-full bg-orange-500" />
          Slopslap
        </Link>
        {user && (
          <ProfileDropdown
            name={user.name}
            items={[
              { label: 'Repositories', icon: <FolderGit2 aria-hidden />, href: '/' },
              ...(user.isOperator ? [{ label: 'Operations', icon: <Activity aria-hidden />, href: '/operations' }] : []),
            ]}
            onSignOut={() => void handleSignOut()}
          />
        )}
      </div>
      {hasFailed && (
        <InlineAlert role="alert" tone="error" title="Sign-out failed" className="mt-3">
          You are still signed in. Try again.
        </InlineAlert>
      )}
      {user?.isOperator && <UpdateBanner apiUrl={apiUrl} />}
    </header>
  );
}

/** A header that finds out by itself who is signed in. */
export function SessionHeader({ apiUrl }: { apiUrl: string }) {
  const [user, setUser] = useState<SignedInUser | null>();
  useEffect(() => {
    // The page below reports the problem if the API is not available.
    fetchUser(apiUrl).then(setUser, () => setUser(null));
  }, [apiUrl]);
  return <SiteHeader apiUrl={apiUrl} user={user} />;
}
