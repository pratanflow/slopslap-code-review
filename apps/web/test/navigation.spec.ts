import { describe, expect, it } from 'vitest';
import { listCrumbs } from '../src/lib/navigation.js';

const labels = (path: string) => listCrumbs(path, (id) => (id === 'r1' ? 'acme/shop' : undefined)).map(({ label }) => label);

describe('breadcrumbs', () => {
  it.each([
    ['/', ['Overview']],
    ['/repositories/new', ['Overview', 'Add repository']],
    ['/repositories/r1', ['Overview', 'acme/shop']],
    ['/repositories/r1/settings', ['Overview', 'acme/shop', 'Settings']],
    ['/repositories/r1/reviews/v1', ['Overview', 'acme/shop', 'Report']],
    ['/operations/ai', ['AI']],
    ['/operations/reviews/v1', ['Operations', 'Trace']],
    ['/settings', ['Settings', 'Domain']],
    ['/settings/backups', ['Settings', 'Backups']],
  ])('names where %s is', (path, expected) => {
    expect(labels(path)).toEqual(expected);
  });

  it('does not repeat the ID of a repository that the user cannot see', () => {
    expect(labels('/repositories/secret')).toEqual(['Overview', 'Repository']);
  });
});
