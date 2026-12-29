'use client';

import { Activity, FolderGit2, Settings, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import InlineAlert from '@/components/kokonutui/inline-alert';
import ProfileDropdown from '@/components/kokonutui/profile-dropdown';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { UpdateBanner } from '@/components/update-banner';
import { fetchUser, signOut, type SignedInUser } from '@/lib/session';
import { cn } from '@/lib/utils';

interface Props {
  apiUrl: string;
  /** Undefined while the session check runs. */
  user?: SignedInUser | null;
  /** The setup has only one way, so it shows no other pages. */
  hasLinks?: boolean;
}

const LINKS = [
  { label: 'Repositories', href: '/', icon: FolderGit2, isForOperators: false },
  { label: 'AI', href: '/operations/ai', icon: Sparkles, isForOperators: true },
  { label: 'Operations', href: '/operations', icon: Activity, isForOperators: true },
  { label: 'Settings', href: '/settings', icon: Settings, isForOperators: true },
];

/** Find the link of a page. The pages of the operator share the start of their address. */
export function findLink(path: string): string | undefined {
  if (path === '/' || path.startsWith('/repositories')) return '/';
  if (path.startsWith('/settings')) return '/settings';
  if (path.startsWith('/operations/ai')) return '/operations/ai';
  return path.startsWith('/operations') ? '/operations' : undefined;
}

/** The product name, the pages, and the account menu. */
export function SiteHeader({ apiUrl, user, hasLinks = true }: Props) {
  const [hasFailed, setHasFailed] = useState(false);
  const current = findLink(usePathname() ?? '');
  const links = LINKS.filter(({ isForOperators }) => user?.isOperator || !isForOperators);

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
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Link
          href="/"
          className="flex h-12 items-center gap-2 rounded-lg text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
        >
          <Logo className="size-7" />
          Slopslap
        </Link>
        {user && hasLinks && links.length > 1 && (
          // On a phone, the pages have a row of their own.
          <nav aria-label="Pages" className="order-last flex w-full gap-1 sm:order-none sm:mr-auto sm:w-auto">
            {links.map(({ label, href, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === current ? 'page' : undefined}
                className={cn(
                  'flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-zinc-400 sm:flex-none sm:px-3.5 [&_svg]:hidden sm:[&_svg]:block sm:[&_svg]:size-4',
                  href === current ? 'bg-zinc-200 font-medium text-zinc-900' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900',
                )}
              >
                <Icon aria-hidden /> {label}
              </Link>
            ))}
          </nav>
        )}
        <div className="flex items-center gap-2">
          <ThemeToggle />
          {user && <ProfileDropdown name={user.name} onSignOut={() => void handleSignOut()} />}
        </div>
      </div>
      {hasFailed && (
        <InlineAlert role="alert" tone="error" title="Sign-out failed" className="mt-3">
          You are still signed in. Try again.
        </InlineAlert>
      )}
      {user?.isOperator && hasLinks && <UpdateBanner apiUrl={apiUrl} />}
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
