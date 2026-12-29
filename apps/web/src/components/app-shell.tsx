'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Dialog } from 'radix-ui';
import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { AppSidebar } from '@/components/app-sidebar';
import { CommandMenu } from '@/components/command-menu';
import InlineAlert from '@/components/kokonutui/inline-alert';
import ProfileDropdown from '@/components/kokonutui/profile-dropdown';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { UpdateProvider } from '@/components/update-toast';
import { useWorkspace } from '@/components/workspace';
import { listCrumbs } from '@/lib/navigation';
import { fullName } from '@/lib/repositories';
import { signOut } from '@/lib/session';
import { cn } from '@/lib/utils';

/** The sidebar, the top bar, and the page. Without a session, only the product name and the page. */
export function AppShell({ children }: { children: ReactNode }) {
  const { apiUrl, user } = useWorkspace();
  const [hasFailed, setHasFailed] = useState(false);
  const isSignedOut = user === null;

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
    <UpdateProvider apiUrl={apiUrl} isOperator={user?.isOperator ?? false}>
      <div className={cn('min-h-dvh', !isSignedOut && 'lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]')}>
        <a
          href="#content"
          className="sr-only z-50 rounded-lg bg-white px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to the content
        </a>
        {!isSignedOut && (
          <aside className="sticky top-0 hidden h-dvh border-r border-zinc-200 bg-(--sidebar) lg:block">
            <AppSidebar />
          </aside>
        )}
        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-zinc-200 bg-(--page)/85 px-4 backdrop-blur sm:px-6">
            {isSignedOut ? (
              <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
                <Logo className="size-6" /> Slopslap
              </Link>
            ) : (
              <>
                <MobileNavigation />
                <Breadcrumbs />
              </>
            )}
            <div className="ml-auto flex shrink-0 items-center gap-1.5">
              {user && <CommandMenu />}
              <ThemeToggle />
              {user && <ProfileDropdown name={user.name} onSignOut={() => void handleSignOut()} />}
            </div>
          </header>
          <main id="content" className="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-20 sm:px-6">
            {hasFailed && (
              <InlineAlert role="alert" tone="error" title="Sign-out failed" className="mb-6">
                You are still signed in. Try again.
              </InlineAlert>
            )}
            {children}
          </main>
        </div>
      </div>
    </UpdateProvider>
  );
}

function Breadcrumbs() {
  const { overview } = useWorkspace();
  const crumbs = listCrumbs(usePathname() ?? '/', (repositoryId) => {
    const found = overview?.repositories.find(({ id }) => id === repositoryId);
    return found && fullName(found);
  });
  return (
    <nav aria-label="Where you are" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-[13px]">
        {crumbs.map(({ label, href }, index) => {
          const isLast = index === crumbs.length - 1;
          return (
            <Fragment key={href + label}>
              {index > 0 && (
                <li aria-hidden className={cn('text-zinc-400', !isLast && 'max-sm:hidden')}>
                  /
                </li>
              )}
              <li className={cn('min-w-0 truncate', index < crumbs.length - 2 && 'max-sm:hidden')}>
                {isLast ? (
                  <span aria-current="page" className="font-medium text-zinc-900">
                    {label}
                  </span>
                ) : (
                  <Link
                    href={href}
                    className="rounded text-zinc-600 outline-none hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
                  >
                    {label}
                  </Link>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}

/** The same sidebar, opened with a button on small screens. */
function MobileNavigation() {
  const [isOpen, setIsOpen] = useState(false);
  const path = usePathname();
  // The page that the user chose is behind the drawer.
  useEffect(() => setIsOpen(false), [path]);
  return (
    <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
      <Dialog.Trigger asChild>
        <Button variant="ghost" size="icon-lg" className="-ml-2 lg:hidden" aria-label="Open the navigation">
          <Menu aria-hidden />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#000]/50 data-open:animate-in data-open:fade-in-0 lg:hidden" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r border-zinc-200 bg-(--sidebar) outline-none data-open:animate-in data-open:slide-in-from-left motion-reduce:animate-none lg:hidden"
        >
          <Dialog.Title className="sr-only">Navigation</Dialog.Title>
          <AppSidebar onClose={() => setIsOpen(false)} />
          <Dialog.Close asChild>
            <Button variant="ghost" size="icon-lg" className="absolute top-2.5 right-2" aria-label="Close the navigation">
              <X aria-hidden />
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
