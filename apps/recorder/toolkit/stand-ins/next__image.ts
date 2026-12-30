import { createElement } from 'react';

/** The recorder has no pictures, so show what stands in for one. */
export default function Image({ alt, className }: { alt?: string; className?: string }) {
  return createElement('span', { role: 'img', 'aria-label': alt, className }, alt);
}
