import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import HomePage from '../src/app/page.js';

describe('home page', () => {
  it('renders the product name', () => {
    const html = renderToStaticMarkup(<HomePage />);

    expect(html).toContain('Slopslap');
  });
});
