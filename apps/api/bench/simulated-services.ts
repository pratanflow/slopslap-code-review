import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { reply, waitLikeGitHub } from './simulated-github.js';
import { createChange, type SyntheticChange } from './synthetic-change.js';

const BASE_SHA = 'b'.repeat(40);
const APP_ID = 1;
/** About one request in 100 fails, half with a rate limit and half with an outage. */
const FAILURE_RATE = 0.01;
/** The mean time that a simulated model needs. A real one takes several times as long. */
const CANDIDATES_MS = 600;
const VERIFICATION_MS = 300;

export interface PullRequest {
  repository: number;
  number: number;
  /** Changed lines. */
  size: number;
  headSha: string;
  summaries: { id: number; body: string }[];
  inlineComments: { id: number; body: string }[];
}

/** A name that must never leave its repository. */
export const markerOf = (repository: number) => `confidential-${repository}-end`;
const hash = (text: string) => createHash('sha1').update(text).digest('hex');

export interface SimulationOptions {
  failureRate?: number;
  /** How many times longer the model takes. */
  slowness?: number;
}

/** Answers as GitHub and OpenRouter, for the API and the worker in their own processes. */
export class SimulatedServices {
  readonly pullRequests = new Map<string, PullRequest>();
  /** What reached a model or a pull request although it belongs to another repository. */
  readonly leaks: string[] = [];
  readonly errors: string[] = [];
  gitHubRequests = 0;
  modelRequests = 0;
  modelFailures = 0;
  private readonly changes = new Map<string, SyntheticChange>();
  private readonly blobs = new Map<string, string>();
  private readonly server: Server;
  private lastId = 0;

  constructor(private readonly options: SimulationOptions = {}) {
    this.server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const [, host, path] = /^\/([^/]+)(\/.*)$/.exec(request.url!)!;
      const url = new URL(`https://${host}${path}`);
      const token = Number(/ghu_(\d+)/.exec(request.headers.authorization ?? '')?.[1]);
      let answer: { status: number; body: unknown };
      try {
        const body = Buffer.concat(chunks).toString();
        answer = host === 'openrouter.ai' ? await this.askModel(url, body) : await this.askGitHub(url, request.method!, body, token);
      } catch (error) {
        this.errors.push(String(error));
        answer = { status: 500, body: {} };
      }
      response.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  open(repository: number, number: number, size: number): PullRequest {
    const headSha = hash(`${repository}/${number}`);
    const pullRequest = { repository, number, size, headSha, summaries: [], inlineComments: [] };
    this.pullRequests.set(`${repository}/${number}`, pullRequest);
    const change = createChange(number, size, markerOf(repository));
    this.changes.set(headSha, change);
    for (const [path, content] of change.tree) this.blobs.set(hash(`${headSha}/${path}`), content);
    return pullRequest;
  }

  private async askGitHub(url: URL, method: string, body: string, caller: number): Promise<{ status: number; body: unknown }> {
    this.gitHubRequests++;
    await waitLikeGitHub();
    const status = method === 'POST' ? 201 : 200;
    const [, repository, path] = /^\/repositories\/(\d+)\/(.+)$/.exec(url.pathname) ?? [];
    if (!path) {
      const answer = reply(url, caller, { method, body });
      return answer === null ? { status: 404, body: {} } : { status, body: answer };
    }

    if (path === 'pulls') {
      const open = [...this.pullRequests.values()].filter((one) => one.repository === Number(repository));
      const [page, size] = ['page', 'per_page'].map((name) => Number(url.searchParams.get(name)));
      const list = open.map(({ number, headSha }) => ({ number, title: `Change ${number}`, draft: false, head: { sha: headSha } }));
      return { status, body: list.slice((page! - 1) * size!, page! * size!) };
    }
    const sha = /[0-9a-f]{40}$/.exec(path)?.[0] ?? '';
    const change = this.changes.get(sha);
    if (path.startsWith('compare/') && change) return { status, body: { merge_base_commit: { sha: BASE_SHA }, files: change.files } };
    if (path.startsWith('git/trees/') && change) {
      const tree = [...change.tree].map(([file, content]) => ({
        ...{ path: file, type: 'blob', mode: '100644' },
        ...{ sha: hash(`${sha}/${file}`), size: Buffer.byteLength(content) },
      }));
      return { status, body: { truncated: false, tree } };
    }
    if (path.startsWith('git/blobs/')) {
      return { status, body: { content: Buffer.from(this.blobs.get(sha)!).toString('base64') } };
    }

    const own = [...(path.startsWith('issues/comments/') ? this.pullRequests.values() : [])].flatMap((one) => one.summaries);
    const edited = own.find(({ id }) => path === `issues/comments/${id}`);
    if (edited) return { status, body: Object.assign(edited, JSON.parse(body)) };
    const [, kind, number, comments] = /^(issues|pulls)\/(\d+)(\/comments)?$/.exec(path) ?? [];
    const pullRequest = this.pullRequests.get(`${repository}/${number}`);
    if (!pullRequest) return { status: 404, body: {} };
    if (!comments) return { status, body: { state: 'open', draft: false, head: { sha: pullRequest.headSha }, base: { sha: BASE_SHA } } };
    const list = kind === 'issues' ? pullRequest.summaries : pullRequest.inlineComments;
    if (method === 'GET') return { status, body: url.searchParams.get('page') === '1' ? list : [] };
    this.findLeaks(body, pullRequest.repository);
    const comment = {
      ...{ start_line: null, line: null, ...JSON.parse(body), id: ++this.lastId },
      ...{ user: { type: 'Bot' }, performed_via_github_app: { id: APP_ID } },
    };
    list.push(comment);
    return { status, body: comment };
  }

  private findLeaks(text: string, repository?: number): void {
    const markers = new Set(text.match(/confidential-\d+-end/g));
    if (repository) markers.delete(markerOf(repository));
    if (markers.size > (repository ? 0 : 1)) this.leaks.push([...markers].join());
  }

  private async askModel(url: URL, body: string): Promise<{ status: number; body: unknown }> {
    if (url.pathname.endsWith('/endpoints/zdr')) {
      return { status: 200, body: { data: [{ model_id: 'simulated/model', tag: 'simulated', safety_retention: false }] } };
    }
    const id = `simulated-${++this.modelRequests}`;
    const [instructions, { content }] = JSON.parse(body).messages as [{ content: string }, { content: string }];
    this.findLeaks(content);
    const isCheck = content.includes('=== Claims to check ===');
    const isDeduplication = content.startsWith('=== Claims ===');
    const isSelection = !isCheck && content.includes('=== Files you can ask for ===');
    const mean = (isCheck ? VERIFICATION_MS : CANDIDATES_MS) * (this.options.slowness ?? 1);
    // Most answers take about the mean, and a few much longer.
    await new Promise((resolve) => setTimeout(resolve, mean * (0.6 - 0.4 * Math.log(1 - Math.random()))));
    if (Math.random() < (this.options.failureRate ?? FAILURE_RATE)) {
      this.modelFailures++;
      const status = this.modelFailures % 2 ? 429 : 503;
      return { status, body: { error: { code: status, message: 'Simulated failure' } } };
    }
    const answer = JSON.stringify(
      isCheck ? checkClaims(content) : isDeduplication ? { groups: [] } : isSelection ? { neededFiles: [] } : findClaims(content),
    );
    // About four characters are one token.
    const [promptTokens, completionTokens] = [Math.ceil((instructions.content.length + content.length) / 4), Math.ceil(answer.length / 4)];
    return {
      status: 200,
      body: {
        ...{ id, object: 'chat.completion', created: 1, model: 'simulated/model' },
        system_fingerprint: null,
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: answer } }],
        usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens, cost: 0 },
      },
    };
  }
}

/** Claim something about the last line of up to three changed files. */
function findClaims(content: string) {
  const sections = [...content.matchAll(/=== Diff of (".*?") .*? ===\n([\s\S]*?)(?=\n\n===|$)/g)].slice(0, 3);
  const defects = sections.map(([, path, lines]) => {
    const line = Number([...lines!.matchAll(/^\+(\d+) \|/gm)].at(-1)![1]);
    const location = { path: JSON.parse(path!) as string, startLine: line, endLine: line };
    const text = 'A sentence of the usual length that describes the problem.';
    return {
      ...{ location, category: 'logic', severity: 'high', claim: `${text} ${line}`, trigger: text, consequence: text },
      ...{ evidence: [{ ...location, observation: text }], openQuestion: null, requirement: null },
    };
  });
  return { defects, advisories: [] };
}

/** Confirm every second claim. */
function checkClaims(content: string) {
  const claims = content.split('=== Claims to check ===\n')[1]!.split('\n').map((line) => JSON.parse(line));
  return {
    verdicts: claims.map(({ number, evidence, location }) => ({
      ...{ number, path: 'A user does it.', trigger: 'shown', origin: 'change', harm: 'real', priority: 4 },
      ...{ evidence, verdict: location.startLine % 2 ? 'valid' : 'invalid', question: null, neededFiles: [], neededNames: [] },
    })),
  };
}
