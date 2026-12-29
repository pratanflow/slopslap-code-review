import { AccessError, RequestError, send } from './request';

export type TaskKind = 'domain' | 'backup' | 'restart' | 'logs';
export type TaskStep =
  | 'prepare'
  | 'ports'
  | 'certificate'
  | 'start'
  | 'backup'
  | 'logs'
  | 'busy'
  | 'terminal'
  | 'interrupted';

export interface MachineTask {
  kind: TaskKind;
  domain: string | null;
  status: 'running' | 'finished' | 'failed';
  step: TaskStep | null;
  /** What the certificate authority said. */
  detail: string | null;
}

export interface Backup {
  name: string;
  size: number;
  createdAt: string;
}

export interface Machine {
  /** False if Slopslap was not installed with the installer. */
  isManaged: boolean;
  version: string | null;
  isWorkerRunning: boolean;
  diskFreeBytes: number | null;
  localUrl: string;
  domain: string | null;
  callbackUrl: string | null;
  backups: Backup[];
  /** In UTC. Null if there is no daily backup. */
  backupHour: number | null;
  logs: { readAt: string; api: string; worker: string; proxy: string } | null;
  task: MachineTask | null;
}

export interface Operator {
  githubId: string;
  name: string | null;
  isYou: boolean;
  canRemove: boolean;
}

const FAILURES: Record<TaskStep, string> = {
  prepare: 'The machine did not start with it.',
  ports: 'Another program uses port 80 or 443. Stop it, and try again.',
  certificate: 'The domain does not lead to this machine yet, so there is no certificate. Nothing was changed.',
  start: 'Slopslap did not start with the change. The logs below may say why.',
  backup: 'The backup could not be saved. Check the free space.',
  logs: 'The logs could not be read.',
  busy: 'Another command of Slopslap is running on the machine. Try again in a few minutes.',
  terminal: 'Docker needs your password on this machine. Use the command in a terminal instead.',
  interrupted: 'It stopped before it was finished. Try again.',
};

export function describeTaskFailure(step: TaskStep | null): string {
  return step ? FAILURES[step] : 'It failed. Try again.';
}

/** Turn what somebody typed or pasted into a domain. Null if it is none. */
export function readDomain(text: string): string | null {
  const name = text.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(name) ? name : null;
}

/** The address that GitHub has to know. */
export const callbackUrl = (domain: string) => `https://${domain}/backend/api/auth/callback/github`;

export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(Math.floor(Math.log10(Math.max(bytes, 1)) / 3), units.length - 1);
  const value = bytes / 1000 ** unit;
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** The hours of a day in the time zone of the reader, in the order in which they are read there. */
export function listHours(): { hour: number; label: string }[] {
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const date = new Date();
    date.setUTCHours(hour, 0, 0, 0);
    const pad = (part: number) => String(part).padStart(2, '0');
    return { hour, label: `${pad(date.getHours())}:${pad(date.getMinutes())}` };
  });
  return hours.sort((a, b) => a.label.localeCompare(b.label));
}

export async function fetchMachine(apiUrl: string): Promise<Machine> {
  const response = await send(`${apiUrl}/operations/machine`, {});
  if (response.status === 404) throw new AccessError('Only an operator can open the settings.');
  if (!response.ok) throw new RequestError('The settings could not be loaded.');
  return response.json();
}

/** The page of the GitHub App, or a page from which the operator finds it. */
export async function fetchAppPage(apiUrl: string): Promise<string> {
  const response = await send(`${apiUrl}/operations/machine/github-app`, {});
  const { page } = response.ok ? ((await response.json()) as { page: string | null }) : { page: null };
  return page ?? 'https://github.com/settings/apps';
}

export async function changeDomain(apiUrl: string, domain: string | null): Promise<void> {
  const response = await change(apiUrl, '/machine/domain', 'PUT', { domain });
  if (response.status === 422) {
    throw new RequestError(`${domain} has no DNS record yet. Add it, wait a few minutes, and try again.`);
  }
  if (response.status === 400) throw new RequestError('This is not a domain. Write it like slopslap.example.com.');
  requireStart(response);
}

export async function startTask(apiUrl: string, kind: 'backup' | 'restart' | 'logs'): Promise<void> {
  requireStart(await change(apiUrl, `/machine/${kind === 'backup' ? 'backups' : kind}`, 'POST'));
}

export async function scheduleBackup(apiUrl: string, hour: number | null): Promise<void> {
  const response = await change(apiUrl, '/machine/backups/schedule', 'PUT', { hour });
  if (!response.ok) throw new RequestError('The time could not be saved. Try again.');
}

export async function fetchOperators(apiUrl: string): Promise<Operator[]> {
  const response = await send(`${apiUrl}/operations/operators`, {});
  if (!response.ok) throw new RequestError('The operators could not be loaded.');
  return ((await response.json()) as { operators: Operator[] }).operators;
}

export async function addOperator(apiUrl: string, login: string): Promise<void> {
  const response = await change(apiUrl, '/operators', 'POST', { login });
  if (response.status === 404 || response.status === 400) throw new RequestError(`GitHub knows nobody called ${login}.`);
  if (response.status === 502) throw new RequestError('GitHub did not answer. Try again in a few minutes.');
  if (response.status === 409) throw new RequestError('The settings file of this server decides who the operators are.');
  if (!response.ok) throw new RequestError('The operator could not be added. Try again.');
}

export async function removeOperator(apiUrl: string, githubId: string): Promise<void> {
  const response = await change(apiUrl, `/operators/${encodeURIComponent(githubId)}`, 'DELETE');
  if (!response.ok && response.status !== 404) throw new RequestError('The operator could not be removed. Try again.');
}

function requireStart(response: Response): void {
  if (response.status === 409) throw new RequestError('The machine is busy with something else. Try again when it is done.');
  if (!response.ok) throw new RequestError('This could not be started. Try again.');
}

function change(apiUrl: string, path: string, method: string, body: object = {}): Promise<Response> {
  return send(`${apiUrl}/operations${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
