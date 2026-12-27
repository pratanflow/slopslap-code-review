/** The most characters that one text of a model may take. */
const MAX_TEXT_LENGTH = 1000;

/**
 * Show a text exactly as it is written. Models and repositories can contain hostile text, which must not notify people,
 * link to other sites or issues, load images, or imitate parts of the report.
 */
export function plain(text: string): string {
  const line = oneLine(text);
  const short = line.length > MAX_TEXT_LENGTH ? `${line.slice(0, MAX_TEXT_LENGTH).toWellFormed()}…` : line;
  return (
    short
      .replace(/[\\`*_{}[\]()<>&|~!$#]/g, '\\$&')
      // GitHub looks for mentions, issues, and addresses after it reads the Markdown. An invisible space stops that.
      .replace(/[@#]|:(?=\/\/)|\b(?:www(?=\.)|GH(?=-))/gi, '$&&#8203;')
  );
}

export function code(text: string): string {
  const line = oneLine(text);
  return line.includes('`') ? plain(line) : `\`${line}\``;
}

/** Remove line breaks, which could start a new block, and characters that change the direction of the text. */
function oneLine(text: string): string {
  return text
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
}
