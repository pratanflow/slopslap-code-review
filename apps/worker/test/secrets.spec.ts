import { describe, expect, it } from 'vitest';
import { isSensitiveFile, redactSecrets } from '../src/context/secrets.js';

// Joined at run time, so that secret scanners do not mistake these samples for real credentials.
const fake = (prefix: string, length = 40) => prefix + 'aB3'.repeat(length).slice(0, length);
const key = (kind: string, body: string) => `-----BEGIN ${kind}-----\n${body}\n-----END ${kind}-----`;

describe('NFR-SEC-006: hide credential values', () => {
  it.each([
    'AKIA' + 'ABCD1234'.repeat(2),
    fake('ghp_', 36),
    fake('github_' + 'pat_'),
    fake('xoxb-'),
    fake('sk_' + 'live_'),
    fake('sk-' + 'or-v1-'),
    fake('AIza', 35),
    `eyJ${fake('')}.eyJ${fake('')}.${fake('')}`,
    fake('gsk_', 52), // Groq, known to secretlint only
    fake('figd_'), // Figma, known to secretlint only
  ])('hides the known format %s wherever it appears', async (secret) => {
    for (const text of [`call("${secret}")`, `// ${secret}`, `+${secret}`, `-${secret}`]) {
      expect(await redactSecrets('a.ts', text)).toBe(text.replace(secret, '[REDACTED]'));
    }
  });

  it.each([
    ['a.ts', 'const dbPassword = "hunter2";', 'const dbPassword = "[REDACTED]";'],
    ['a.ts', "-  apiKey: 'correct-horse',", "-  apiKey: '[REDACTED]',"],
    ['a.ts', 'const token: string = "it\'s-secret";', 'const token: string = "[REDACTED]";'],
    ['a.py', 'config["secret_key"] = "hunter22"', 'config["secret_key"] = "[REDACTED]"'],
    ['a.json', '{ "clientSecret": "hunter22" }', '{ "clientSecret": "[REDACTED]" }'],
    ['a.ts', '"postgres://app:hunter2@db/shop"', '"postgres://app:[REDACTED]@db/shop"'],
    ['a.ts', `headers: "Bearer ${fake('')}"`, 'headers: "Bearer [REDACTED]"'],
    ['compose.yml', '+  POSTGRES_PASSWORD: hunter2', '+  POSTGRES_PASSWORD: [REDACTED]'],
    ['deploy.sh', 'export API_TOKEN=hunter22', 'export API_TOKEN=[REDACTED]'],
  ])('in %s, turns %j into %j', async (path, text, expected) => {
    expect(await redactSecrets(path, text)).toBe(expected);
  });

  it.each([
    ['a.ts', 'const token = await createToken(user);'],
    ['a.ts', 'const url = `https://api.test/?token=${token}`;'],
    ['a.ts', "const invalidToken = 'Your session has expired';"],
    ['a.ts', 'if (count === 0) throw new Error("No items");'],
    ['a.ts', "import { redactSecrets } from './secrets.js';"],
    ['a.ts', "fetch(url, { credentials: 'include' });"],
    ['ci.yml', 'token: ${{ secrets.GITHUB_TOKEN }}'],
    ['deploy.sh', 'PASSWORD=$DB_PASSWORD'],
  ])('in %s, keeps %j', async (path, text) => {
    expect(await redactSecrets(path, text)).toBe(text);
  });

  it('ignores a comment that turns secretlint off', async () => {
    const secret = fake('figd_');

    expect(await redactSecrets('a.ts', `// secretlint-disable\nuse("${secret}");`)).not.toContain(secret);
  });

  it('hides several tokens in one file', async () => {
    const text = [fake('figd_'), fake('gsk_', 52), fake('figd_')].map((secret) => `use("${secret}");`).join('\n');

    expect(await redactSecrets('a.ts', text)).toBe(Array(3).fill('use("[REDACTED]");').join('\n'));
  });

  it('hides a private key without changing the number of lines', async () => {
    const text = `const a = 1;\n${key('RSA PRIVATE KEY', 'line-1\nline-2')}\nconst b = 2;`;

    expect(await redactSecrets('a.ts', text)).toBe(
      `const a = 1;\n${key('RSA PRIVATE KEY', '[REDACTED]\n[REDACTED]')}\nconst b = 2;`,
    );
  });

  it('hides part of a key when a diff shows only some lines', async () => {
    const line = 'aB3+'.repeat(16);

    expect(await redactSecrets('a.txt', `@@ -2 +2 @@\n-${line}\n+${line}`)).toBe('@@ -2 +2 @@\n-[REDACTED]\n+[REDACTED]');
    expect(await redactSecrets('a.txt', `+-----BEGIN PRIVATE KEY-----\n+short`)).not.toContain('short');
  });

  it.each([
    ['password'],
    ['password="'],
    ['password=\'password="'],
    ['eyJ'],
    ['://a:'],
    ['-----BEGIN PRIVATE KEY-----'],
    ['Bearer '],
    ['figd_'],
    [`${fake('figd_')} `],
    [' '],
    ['A'],
  ])('NFR-SEC-007: scans a crafted file full of %j quickly', async (part) => {
    const start = performance.now();
    await redactSecrets('a.yml', part.repeat(200_000 / part.length));

    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('isSensitiveFile', () => {
  it.each(['.env', 'apps/api/.env.production', 'deploy/server.pem', '.ssh/id_rsa', 'config/secrets.yml', '.npmrc'])(
    'includes %s',
    (path) => expect(isSensitiveFile(path)).toBe(true),
  );

  it.each(['.env.example', 'src/secrets.ts', 'src/environment.ts', 'src/keyboard.ts', 'package.json'])(
    'leaves out %s',
    (path) => expect(isSensitiveFile(path)).toBe(false),
  );
});
