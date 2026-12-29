import { type ComponentProps, createElement } from 'react';

interface Props extends Omit<ComponentProps<'a'>, 'href'> {
  href: string | { pathname?: string };
  prefetch?: unknown;
  replace?: unknown;
  scroll?: unknown;
}

/** Shows the link, but stays on the page, because there is no other one. */
export default function Link({ href, prefetch, replace, scroll, onClick, ...props }: Props) {
  return createElement('a', {
    ...props,
    href: typeof href === 'string' ? href : (href.pathname ?? '#'),
    onClick: (event) => {
      onClick?.(event);
      event.preventDefault();
    },
  });
}
