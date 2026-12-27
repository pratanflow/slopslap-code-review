import type { LineRange } from '../pipeline/line-range.js';
import { code } from './markdown.js';

/** Return a function that links to lines of one revision on GitHub, such as "src/pay.ts:5". */
export function linksTo(repositoryUrl: string, headSha: string): (range: LineRange) => string {
  return ({ path, startLine, endLine }) => {
    const file = path.split('/').map(encodeURIComponent).join('/');
    const [lines, anchor] =
      startLine === endLine ? [startLine, `L${startLine}`] : [`${startLine}-${endLine}`, `L${startLine}-L${endLine}`];
    return `[${code(`${path}:${lines}`)}](<${repositoryUrl}/blob/${headSha}/${file}#${anchor}>)`;
  };
}
