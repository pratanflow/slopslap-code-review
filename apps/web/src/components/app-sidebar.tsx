'use client';

import { Activity, FolderGit2, LayoutDashboard, type LucideIcon, Plus, Settings, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/affectui/skeleton';
import { Tooltip } from '@/components/affectui/tooltip';
import { StatusMark } from '@/components/kokonutui/ai-test-results';
import { Logo } from '@/components/logo';
import { UpdateButton } from '@/components/update-toast';
import { useWorkspace } from '@/components/workspace';
import { readRepositoryId, SETTINGS } from '@/lib/navigation';
import { countDefects, type RepositoryState, sortByUrgency } from '@/lib/overview';
import { count, isActive } from '@/lib/reports';
import { fullName } from '@/lib/repositories';
import { cn } from '@/lib/utils';

const ROW =
  'flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-zinc-400';

/** Every page is one click away. What the user is looking at now also shows its parts. */
export function AppSidebar({ onClose }: { onClose?: () => void }) {
  const { user, overview, overviewError } = useWorkspace();
  const path = usePathname() ?? '/';
  const current = readRepositoryId(path);
  return (
    <div className="flex h-full flex-col">
      <Link
        href="/"
        className="flex h-14 shrink-0 items-center gap-2 border-b border-zinc-200 px-5 font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:ring-inset"
      >
        <Logo className="size-6" /> Slopslap
      </Link>
      <nav aria-label="Pages" className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-2.5 pt-4">
        <ul className="flex flex-col gap-0.5">
          <Item href="/" icon={LayoutDashboard} isCurrent={path === '/'}>
            Overview
          </Item>
        </ul>
        <Group
          title="Repositories"
          action={
            user && (
              <Tooltip content="Add repository" side="right">
                <Link
                  href="/repositories/new"
                  aria-label="Add repository"
                  className="flex size-6 items-center justify-center rounded-md text-zinc-500 outline-none hover:bg-zinc-200 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
                >
                  <Plus aria-hidden className="size-3.5" />
                </Link>
              </Tooltip>
            )
          }
        >
          {!overview &&
            overviewError === undefined &&
            [96, 64, 80].map((width) => (
              <li key={width} aria-hidden className={ROW}>
                <Skeleton width={16} height={16} radius={4} />
                <Skeleton width={width} height={10} />
              </li>
            ))}
          {overview?.repositories.length === 0 && <li className="px-2.5 py-1 text-[13px] text-zinc-500">None yet</li>}
          {overview &&
            sortByUrgency(overview.repositories).map((repository) => (
              <Repository key={repository.id} repository={repository} path={path} isCurrent={repository.id === current} />
            ))}
        </Group>
        {user?.isOperator && (
          <Group title="Administration">
            <Item
              href="/operations"
              icon={Activity}
              isCurrent={path === '/operations' || path.startsWith('/operations/reviews')}
            >
              Operations
            </Item>
            <Item href="/operations/ai" icon={Sparkles} isCurrent={path === '/operations/ai'}>
              AI
            </Item>
            <Item href="/settings" icon={Settings} isCurrent={false} isOpen={path.startsWith('/settings')}>
              Settings
            </Item>
            {path.startsWith('/settings') && (
              <Children>
                {SETTINGS.map(({ id, label, href }) => (
                  <Child key={id} href={href} isCurrent={path === href}>
                    {label}
                  </Child>
                ))}
              </Children>
            )}
          </Group>
        )}
      </nav>
      <UpdateButton onShown={onClose} />
    </div>
  );
}

function Repository({ repository, path, isCurrent }: { repository: RepositoryState; path: string; isCurrent: boolean }) {
  const { id, permission, activeDefects, latestReview } = repository;
  const home = `/repositories/${id}`;
  const defects = countDefects(activeDefects);
  const isUrgent = activeDefects.critical + activeDefects.high > 0;
  const isAdmin = permission === 'admin';
  return (
    <>
      <Item href={home} icon={FolderGit2} isCurrent={isCurrent && !isAdmin} isOpen={isCurrent} title={fullName(repository)}>
        <span className="min-w-0 flex-1 truncate">{repository.name}</span>
        {latestReview && isActive(latestReview) && (
          <>
            <StatusMark tone="running" className="size-3.5" />
            <span className="sr-only">A review is in progress.</span>
          </>
        )}
        {defects > 0 && (
          <span
            title={count(defects, 'active defect')}
            className={cn(
              'min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-medium tabular-nums',
              isUrgent ? 'bg-rose-500/[0.12] text-rose-700' : 'bg-amber-500/[0.14] text-amber-800',
            )}
          >
            {defects}
            <span className="sr-only"> active defects</span>
          </span>
        )}
      </Item>
      {isCurrent && isAdmin && (
        <Children>
          <Child href={home} isCurrent={!path.endsWith('/settings')}>
            Reviews
          </Child>
          <Child href={`${home}/settings`} isCurrent={path.endsWith('/settings')}>
            Settings
          </Child>
        </Children>
      )}
    </>
  );
}

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-1 flex h-6 items-center justify-between pr-1 pl-2.5">
        <h2 className="text-xs font-medium text-zinc-500">{title}</h2>
        {action}
      </div>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

interface ItemProps {
  href: string;
  icon: LucideIcon;
  isCurrent: boolean;
  /** One of its parts is the current page. */
  isOpen?: boolean;
  title?: string;
  children: ReactNode;
}

function Item({ href, icon: Icon, isCurrent, isOpen = isCurrent, title, children }: ItemProps) {
  return (
    <li>
      <Link
        href={href}
        title={title}
        aria-current={isCurrent ? 'page' : undefined}
        className={cn(
          ROW,
          isCurrent ? 'bg-zinc-200/70' : 'hover:bg-zinc-200/50',
          isOpen ? 'font-medium text-zinc-900' : 'text-zinc-600 hover:text-zinc-900',
        )}
      >
        <Icon aria-hidden className={cn('size-4 shrink-0', isOpen && 'text-orange-500')} />
        {children}
      </Link>
    </li>
  );
}

function Children({ children }: { children: ReactNode }) {
  return (
    <li>
      <ul className="ml-[1.125rem] flex flex-col gap-0.5 border-l border-zinc-200 py-0.5 pl-2.5">{children}</ul>
    </li>
  );
}

function Child({ href, isCurrent, children }: { href: string; isCurrent: boolean; children: ReactNode }) {
  return (
    <li>
      <Link
        href={href}
        aria-current={isCurrent ? 'page' : undefined}
        className={cn(ROW, 'h-7', isCurrent ? 'bg-zinc-200/70 font-medium text-zinc-900' : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900')}
      >
        {children}
      </Link>
    </li>
  );
}
