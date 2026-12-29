import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Workspace } from '../src/components/workspace.js';
import HomePage from '../src/app/(dashboard)/page.js';

async function render(query: { error?: string }): Promise<string> {
  return renderToStaticMarkup(
    <Workspace apiUrl="http://api.test">{await HomePage({ searchParams: Promise.resolve(query) })}</Workspace>,
  );
}

describe('home page', () => {
  it('renders the product name', async () => {
    expect(await render({})).toContain('Slopslap');
  });

  // FR-AUTH-001
  it('explains a failed sign-in without repeating the error from the URL', async () => {
    const html = await render({ error: 'injected-text' });

    expect(html).toContain('Sign-in did not complete');
    expect(html).not.toContain('injected-text');
  });
});
