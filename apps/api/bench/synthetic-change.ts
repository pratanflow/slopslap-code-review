/** A pull request with made-up code. Its size counts added and removed lines, as in NFR-PERF-001. */
export interface SyntheticChange {
  /** As GitHub's comparison lists them. */
  files: { filename: string; status: string; changes: number; patch: string }[];
  /** The complete repository at the new revision. */
  tree: Map<string, string>;
}

type Line = [type: ' ' | '-' | '+', text: string];

const ENTITIES = [
  ...['Order', 'Invoice', 'Customer', 'Product', 'Shipment', 'Refund', 'Coupon', 'Supplier', 'Ticket', 'Booking'],
  ...['Payment', 'Contract', 'Employee', 'Location', 'Message', 'Report', 'Device', 'Project', 'Campaign', 'Vehicle'],
];

const DATABASE = `export interface Database {
  query<T>(text: string, values: unknown[]): Promise<T[]>;
  /** Runs all of the work, or none of it. */
  transaction<T>(work: (database: Database) => Promise<T>): Promise<T>;
}
`;
const HTTP = `export interface Request {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: unknown;
  /** Set by the sign-in middleware before any route runs. */
  user: { id: string; tenantId: string; isAdmin: boolean };
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
`;

/**
 * Create a change with exactly this many changed lines. The same seed gives the same code. About every third place that
 * can be wrong is wrong. The marker appears in every file, so a test notices code that reaches the wrong repository.
 */
export function createChange(seed: number, size: number, marker: string): SyntheticChange {
  let state = seed + 1;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  random();
  /** Choose the correct code, or the defective one. */
  const pick = (correct: string, defective: string) => (random() < 1 / 3 ? defective : correct);

  const change: SyntheticChange = { files: [], tree: new Map() };
  change.tree.set('src/lib/database.ts', `// ${marker}\n${DATABASE}`).set('src/lib/http.ts', `// ${marker}\n${HTTP}`);
  let left = size;
  function add(filename: string, status: string, lines: Line[]): boolean {
    const changes = lines.filter(([type]) => type !== ' ').length;
    if (changes > left) return false;
    left -= changes;
    const before = lines.filter(([type]) => type !== '+').length;
    const after = lines.filter(([type]) => type !== '-');
    const header = `@@ -${before && 1},${before} +1,${after.length} @@`;
    const patch = [header, ...lines.map((line) => line.join(''))].join('\n');
    change.files.push({ filename, status, changes, patch });
    change.tree.set(filename, `${after.map(([, text]) => text).join('\n')}\n`);
    return true;
  }

  const first = Math.floor(random() * ENTITIES.length);
  for (let index = 0; index < ENTITIES.length; index++) {
    const entity = ENTITIES[(first + index) % ENTITIES.length]!;
    const folder = `src/${entity.toLowerCase()}`;
    const fits =
      add(`${folder}/service.ts`, 'modified', service(entity, marker, pick)) &&
      add(`${folder}/store.ts`, 'added', added(store(entity, marker, pick))) &&
      add(`${folder}/routes.ts`, 'added', added(routes(entity, marker, pick)));
    if (!fits) break;
  }
  // The first and the last line are not part of an entry.
  if (left >= 3) {
    const labels = Array.from({ length: left - 3 }, (_, index) => `  'label.${index}': 'Text number ${index}',`);
    add('src/labels.ts', 'added', added([`// ${marker}`, 'export const labels: Record<string, string> = {', ...labels, '};'].join('\n')));
  }
  return change;
}

const added = (code: string): Line[] => code.split('\n').map((text) => ['+', text]);
type Pick = (correct: string, defective: string) => string;

/** The old version is replaced, so the change also has removed lines. */
function service(entity: string, marker: string, pick: Pick): Line[] {
  const same = `// ${marker}
import { HttpError } from '../lib/http.js';
import { type ${entity}, ${entity}Store } from './store.js';

/** The rules for a ${entity.toLowerCase()}. */
export class ${entity}Service {
  constructor(private readonly store: ${entity}Store) {}
`;
  const removed = `
  async total(tenantId: string) {
    const items = await this.store.list(tenantId, 0, 1000);
    let total = 0;
    for (const item of items) {
      total += item.amountInCents;
    }
    return total;
  }

  async find(tenantId: string, id: string) {
    return this.store.find(tenantId, id);
  }

  async rename(tenantId: string, id: string, name: string) {
    await this.store.rename(tenantId, id, name);
  }

  async remove(tenantId: string, id: string) {
    await this.store.remove(tenantId, id);
  }`;
  const replaced = `
  /** Return the average amount in cents. A new tenant has no items yet, and then it is 0. */
  async average(tenantId: string): Promise<number> {
    const items = await this.store.list(tenantId, 0, 100);
    ${pick('if (items.length === 0) return 0;', '// All items of the tenant count.')}
    const total = items.reduce((sum, item) => sum + item.amountInCents, 0);
    return Math.round(total / items.length);
  }

  async find(tenantId: string, id: string): Promise<${entity}> {
    const found = await this.store.find(tenantId, id);
    if (!found) throw new HttpError(404, 'Not found.');
    return found;
  }

  /** Only a draft can still change. */
  async rename(tenantId: string, id: string, name: string): Promise<void> {
    const current = await this.find(tenantId, id);
    ${pick("if (current.status !== 'draft') {", "if (current.status === 'draft') {")}
      throw new HttpError(409, 'Only a draft can be renamed.');
    }
    await this.store.rename(tenantId, id, name.trim());
  }

  /** Take a discount in percent off the amount. */
  async discount(tenantId: string, id: string, percent: number): Promise<number> {
    if (${pick('percent < 0 || percent > 100', 'percent < 0')}) throw new HttpError(400, 'The discount is not valid.');
    const { amountInCents } = await this.find(tenantId, id);
    const reduced = Math.round(amountInCents * (1 - percent / 100));
    await this.store.setAmount(tenantId, id, reduced);
    return reduced;
  }

  /** Move an amount from one item to another, completely or not at all. */
  async move(tenantId: string, from: string, to: string, cents: number): Promise<void> {
    if (!Number.isInteger(cents) || cents <= 0) throw new HttpError(400, 'The amount is not valid.');
    const [source, target] = await Promise.all([this.find(tenantId, from), this.find(tenantId, to)]);
    if (source.amountInCents < cents) throw new HttpError(409, 'The amount is too small.');
    await this.store.moveAmount(tenantId, source.id, target.id, cents);
  }`;
  const tag = (type: Line[0], code: string): Line[] => code.split('\n').map((text) => [type, text]);
  return [...tag(' ', same.trimEnd()), ...tag('-', removed), ...tag('+', replaced), [' ', '}']];
}

function store(entity: string, marker: string, pick: Pick): string {
  const table = `${entity.toLowerCase()}s`;
  return `// ${marker}
import type { Database } from '../lib/database.js';

export interface ${entity} {
  id: string;
  tenantId: string;
  name: string;
  status: 'draft' | 'active' | 'archived';
  amountInCents: number;
}

/** Reads and writes the table "${table}". Every query is limited to one tenant. */
export class ${entity}Store {
  constructor(private readonly database: Database) {}

  /** Pages start at 0. */
  async list(tenantId: string, page: number, size: number): Promise<${entity}[]> {
    const text = 'SELECT * FROM ${table} WHERE "tenantId" = $1 ORDER BY id LIMIT $2 OFFSET $3';
    return this.database.query<${entity}>(text, [tenantId, size, ${pick('page * size', '(page + 1) * size')}]);
  }

  async find(tenantId: string, id: string): Promise<${entity} | undefined> {
    const text = 'SELECT * FROM ${table} WHERE "tenantId" = $1 AND id = $2';
    const [found] = await this.database.query<${entity}>(text, [tenantId, id]);
    return found;
  }

  /** Find items whose name contains the text that a user typed. */
  async search(tenantId: string, typed: string): Promise<${entity}[]> {
    ${pick(
      `const text = 'SELECT * FROM ${table} WHERE "tenantId" = $1 AND name ILIKE $2 LIMIT 50';
    return this.database.query<${entity}>(text, [tenantId, \`%\${typed}%\`]);`,
      `const text = \`SELECT * FROM ${table} WHERE "tenantId" = $1 AND name ILIKE '%\${typed}%' LIMIT 50\`;
    return this.database.query<${entity}>(text, [tenantId]);`,
    )}
  }

  async rename(tenantId: string, id: string, name: string): Promise<void> {
    const text = 'UPDATE ${table} SET name = $3 WHERE "tenantId" = $1 AND id = $2';
    await this.database.query(text, [tenantId, id, name]);
  }

  async setAmount(tenantId: string, id: string, amountInCents: number): Promise<void> {
    const text = 'UPDATE ${table} SET "amountInCents" = $3 WHERE "tenantId" = $1 AND id = $2';
    await this.database.query(text, [tenantId, id, amountInCents]);
  }

  async moveAmount(tenantId: string, from: string, to: string, cents: number): Promise<void> {
    const text = 'UPDATE ${table} SET "amountInCents" = "amountInCents" + $3 WHERE "tenantId" = $1 AND id = $2';
    await this.database.transaction(async (database) => {
      await database.query(text, [tenantId, from, -cents]);
      await ${pick('database', 'this.database')}.query(text, [tenantId, to, cents]);
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    const text = 'DELETE FROM ${table} WHERE ${pick('"tenantId" = $1 AND id = $2', '"tenantId" = $1 OR id = $2')}';
    await this.database.query(text, [tenantId, id]);
  }
}`;
}

function routes(entity: string, marker: string, pick: Pick): string {
  return `// ${marker}
import { HttpError, type Request } from '../lib/http.js';
import type { ${entity} } from './store.js';
import { ${entity}Service } from './service.js';
import { ${entity}Store } from './store.js';

const PAGE_SIZE = 20;

/** The addresses below "/${entity.toLowerCase()}s". */
export class ${entity}Routes {
  constructor(
    private readonly service: ${entity}Service,
    private readonly store: ${entity}Store,
  ) {}

  async list({ query, user }: Request): Promise<{ items: ${entity}[] }> {
    const page = Number(query.page ?? 0);
    if (!Number.isInteger(page) || page < 0) throw new HttpError(400, 'The page is not valid.');
    return { items: await this.store.list(user.tenantId, page, PAGE_SIZE) };
  }

  async search({ query, user }: Request): Promise<{ items: ${entity}[] }> {
    const typed = query.text?.trim();
    if (!typed) return { items: [] };
    return { items: await this.store.search(user.tenantId, typed) };
  }

  async show({ params, user }: Request): Promise<${entity}> {
    return this.service.find(user.tenantId, params.id!);
  }

  async rename({ params, body, user }: Request): Promise<void> {
    const { name } = body as { name?: unknown };
    if (typeof name !== 'string' || name.trim() === '') throw new HttpError(400, 'The name is missing.');
    ${pick('await ', '')}this.service.rename(user.tenantId, params.id!, name);
  }

  async discount({ params, body, user }: Request): Promise<{ amountInCents: number }> {
    const percent = Number((body as { percent?: unknown }).percent);
    if (Number.isNaN(percent)) throw new HttpError(400, 'The discount is missing.');
    return { amountInCents: await this.service.discount(user.tenantId, params.id!, percent) };
  }

  /** Only administrators may delete. */
  async remove({ params, user }: Request): Promise<void> {
    ${pick("if (!user.isAdmin) throw new HttpError(403, 'Only administrators may delete.');", '// The sign-in middleware has checked the user.')}
    await this.service.find(user.tenantId, params.id!);
    await this.store.remove(user.tenantId, params.id!);
  }
}`;
}
