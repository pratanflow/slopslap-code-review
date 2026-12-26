import { posix } from 'node:path';
import { lintSource } from '@secretlint/core';
import { presetRecommend } from '@secretlint/core/builtin';
import { isCode, isUnsupportedCode } from './imports.js';

/** Stands in for a credential. The review still sees that one is written here, but not its value. */
export const REDACTED = '[REDACTED]';

const SENSITIVE_FILES = [
  /^\.env(?:\..+)?$/,
  /^\.(?:npmrc|netrc|pypirc|pgpass|htpasswd)$/,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/,
  /\.(?:pem|key|p12|pfx|jks|keystore|tfstate|tfvars)$/,
  /^(?:credentials|secrets?)\.(?:json|ya?ml|toml)$/,
];
const EXAMPLE_FILE = /\.(?:example|sample|template)$/;

/** The rules of secretlint know the exact token formats of many services. */
const SECRETLINT_RULES = [
  {
    id: '@secretlint/secretlint-rule-preset-recommend',
    rule: presetRecommend,
    // Otherwise a comment in the reviewed code could turn the detection off.
    rules: [{ id: '@secretlint/secretlint-rule-filter-comments', disabled: true }],
  },
];

// The patterns below also find what secretlint leaves out: other formats, shortened tokens, and values
// that only their name gives away.

// A credential can follow the "+" or "-" of a diff line, but not the middle of a longer word.
const START = String.raw`(?:(?<![\w-])|(?<=^[+-]))`;

const KNOWN_FORMATS = new RegExp(
  START +
    '(?:' +
    [
      String.raw`A(?:KIA|SIA)[0-9A-Z]{16}`, // AWS
      String.raw`gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{20,}`,
      String.raw`glpat-[\w-]{20,}`,
      String.raw`xox[abeprs]-[\w-]{10,}`, // Slack
      String.raw`(?:sk|rk)_(?:live|test)_\w{16,}|whsec_\w{16,}`, // Stripe
      String.raw`sk-[\w-]{20,}`, // OpenAI, Anthropic, and OpenRouter
      String.raw`AIza[\w-]{35}`, // Google
      String.raw`npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}`,
      String.raw`SG\.[\w-]{16,}\.[\w-]{16,}`, // SendGrid
      String.raw`eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}`, // JSON Web Token
    ].join('|') +
    ')',
  'gm',
);

const NAME = String.raw`(?:passw(?:or)?d|passphrase|pwd|secret|token|credential|(?:api|access|private|signing|encryption)[_-]?key)[\w-]{0,40}`;
/**
 * A name such as "dbPassword" with a quoted value, in code or JSON. Values with spaces are usually messages.
 * "include" and "same-origin" are options of fetch, not credentials.
 */
const QUOTED_VALUE = new RegExp(
  String.raw`(${NAME}["']?\]?\s{0,5}(?::\s{0,5}\w{1,40}\s{0,5})?(?:=>|:=|={1,3}|:)\s{0,5})(["'\x60])(?!\$\{|(?:include|same-origin)\2)(?:(?!\2)\S){6,}`,
  'gi',
);
/** The same without quotes, as in YAML and shell files. In code this would hide ordinary expressions. */
const PLAIN_VALUE = new RegExp(String.raw`(${NAME}\s{0,5}[=:]\s{0,5})(?!["'$<{[])\S{6,}$`, 'gim');

const PRIVATE_KEY = /(-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----)([\s\S]*?)(-----END|(?![\s\S]))/g;
/** The middle of a key or certificate, when a diff shows only some of its lines. */
const ENCODED_LINE = /^([+\- ]?)[A-Za-z0-9+/=]{60,}$/gm;
const URL_PASSWORD = /(:\/\/[^\s:@/"'`]{0,100}:)(?!\$)[^\s@/"'`]{3,}(?=@)/g;
const AUTHORIZATION = /\b(Basic|Bearer) [\w+/=.~-]{16,}/g;

/** Files that exist to hold credentials. They are never read. */
export function isSensitiveFile(path: string): boolean {
  const name = posix.basename(path).toLowerCase();
  return !EXAMPLE_FILE.test(name) && SENSITIVE_FILES.some((pattern) => pattern.test(name));
}

/**
 * Hide credential values in a source file or diff (NFR-SEC-006). Line numbers stay the same.
 * This recognizes common formats and names. It cannot find every credential.
 */
export async function redactSecrets(path: string, text: string): Promise<string> {
  return redactKnownTokens(path, redactPatterns(path, text));
}

async function redactKnownTokens(path: string, text: string): Promise<string> {
  const { messages } = await lintSource({
    source: { filePath: path, ext: posix.extname(path), content: text, contentType: 'text' },
    options: { noPhysicFilePath: true, config: { rules: SECRETLINT_RULES } },
  });
  let redacted = text;
  // Start at the end, so that the earlier positions stay correct.
  for (const { range } of messages.toSorted((a, b) => b.range[0] - a.range[0])) {
    const [start, end] = range;
    const found = redacted.slice(start, end);
    // Its secret part is hidden already, as in a database URL.
    if (found.includes(REDACTED)) continue;
    redacted = redacted.slice(0, start) + found.replace(/[^\n]+/g, REDACTED) + redacted.slice(end);
  }
  return redacted;
}

function redactPatterns(path: string, text: string): string {
  const redacted = text
    .replace(
      PRIVATE_KEY,
      (_, begin: string, body: string, end: string) =>
        begin + body.replace(/^([+\- ]?)[^\n]+/gm, `$1${REDACTED}`) + end,
    )
    .replace(ENCODED_LINE, `$1${REDACTED}`)
    .replace(KNOWN_FORMATS, REDACTED)
    .replace(URL_PASSWORD, `$1${REDACTED}`)
    .replace(AUTHORIZATION, `$1 ${REDACTED}`)
    .replace(QUOTED_VALUE, `$1$2${REDACTED}`);
  return isCode(path) || isUnsupportedCode(path) ? redacted : redacted.replace(PLAIN_VALUE, `$1${REDACTED}`);
}
