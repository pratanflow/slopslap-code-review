import { clsx } from './clsx.js';

export { clsx as cx };
export const cva =
  (base?: string) =>
  (props?: { className?: string; class?: string }): string =>
    clsx(base, props?.className, props?.class);
