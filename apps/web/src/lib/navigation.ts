/** The pages of the settings. Each shows one subject. */
export const SETTINGS = [
  { id: 'domain', label: 'Domain', href: '/settings' },
  { id: 'backups', label: 'Backups', href: '/settings/backups' },
  { id: 'operators', label: 'Operators', href: '/settings/operators' },
  { id: 'system', label: 'System', href: '/settings/system' },
] as const;
export type SettingsSection = (typeof SETTINGS)[number]['id'];

export interface Crumb {
  label: string;
  href: string;
}

/** The repository that a page belongs to. */
export function readRepositoryId(path: string): string | undefined {
  const [, root, id] = path.split('/');
  return root === 'repositories' && id && id !== 'new' ? decodeURIComponent(id) : undefined;
}

/** Name where a page is, from the outside to the inside. */
export function listCrumbs(path: string, nameOf: (repositoryId: string) => string | undefined): Crumb[] {
  const [, root, second, third] = path.split('/');
  const overview = { label: 'Overview', href: '/' };
  if (root === 'repositories') {
    if (second === 'new') return [overview, { label: 'Add repository', href: path }];
    const repositoryId = readRepositoryId(path);
    if (!repositoryId) return [overview];
    const home = `/repositories/${second}`;
    const crumbs = [overview, { label: nameOf(repositoryId) ?? 'Repository', href: home }];
    if (third === 'settings') crumbs.push({ label: 'Settings', href: path });
    if (third === 'reviews') crumbs.push({ label: 'Report', href: path });
    return crumbs;
  }
  if (root === 'operations') {
    if (second === 'ai') return [{ label: 'AI', href: path }];
    const operations = { label: 'Operations', href: '/operations' };
    return second === 'reviews' ? [operations, { label: 'Trace', href: path }] : [operations];
  }
  if (root === 'settings') {
    const section = SETTINGS.find(({ href }) => href === path);
    return [{ label: 'Settings', href: '/settings' }, ...(section ? [{ label: section.label, href: path }] : [])];
  }
  return [overview];
}
