import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HomePage from '../src/app/page.js';

async function render(query: { error?: string }): Promise<string> {
  return renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve(query) }));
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
