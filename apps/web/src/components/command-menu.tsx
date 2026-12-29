'use client';

import { Activity, FolderGit2, GitPullRequest, LayoutDashboard, Plus, Settings, Sparkles, SunMoon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import ActionSearchBar, { type CommandItem } from '@/components/kokonutui/action-search-bar';
import { useWorkspace } from '@/components/workspace';
import { SETTINGS } from '@/lib/navigation';
import { fullName } from '@/lib/repositories';
import { readTheme, saveTheme } from '@/lib/theme';

/** Finds every page, repository, and recent review, also with the keyboard. */
export function CommandMenu() {
  const { user, overview } = useWorkspace();
  const router = useRouter();
  const names = new Map(overview?.repositories.map((repository) => [repository.id, fullName(repository)]));
  const icon = { className: 'size-4' };
  const items: CommandItem[] = [
    ...[...names].map(([id, label]) => ({ id: `/repositories/${id}`, label, icon: <FolderGit2 {...icon} />, group: 'Repositories' })),
    ...(overview?.recentReviews ?? []).map(({ id, repositoryId, pullRequest, headSha }) => ({
      id: `/repositories/${repositoryId}/reviews/${id}`,
      label: `${names.get(repositoryId) ?? 'Repository'} #${pullRequest} at ${headSha.slice(0, 7)}`,
      icon: <GitPullRequest {...icon} />,
      group: 'Recent reviews',
    })),
    { id: '/', label: 'Overview', icon: <LayoutDashboard {...icon} />, group: 'Pages' },
    ...(user?.isOperator
      ? [
          { id: '/operations', label: 'Operations', icon: <Activity {...icon} />, group: 'Pages', keywords: ['metrics', 'failures', 'cost'] },
          { id: '/operations/ai', label: 'AI', icon: <Sparkles {...icon} />, group: 'Pages', keywords: ['model', 'provider'] },
          ...SETTINGS.map(({ label, href }) => ({
            id: href,
            label: `Settings: ${label}`,
            icon: <Settings {...icon} />,
            group: 'Pages',
          })),
        ]
      : []),
    { id: '/repositories/new', label: 'Add repository', icon: <Plus {...icon} />, group: 'Actions', keywords: ['connect', 'new'] },
    { id: 'theme', label: 'Switch between dark and light', icon: <SunMoon {...icon} />, group: 'Actions', keywords: ['theme'] },
  ];
  return (
    <ActionSearchBar
      shortcut
      className="hidden w-64 md:block"
      label="Search repositories, reviews, and pages"
      placeholder="Search…"
      items={items}
      onSelect={({ id }) => {
        if (id === 'theme') saveTheme(readTheme() === 'dark' ? 'light' : 'dark');
        else router.push(id);
      }}
    />
  );
}
