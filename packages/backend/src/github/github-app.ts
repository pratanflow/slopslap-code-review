import { type KeyObject, sign } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { type BackendConfig, CONFIG } from '../config.js';
import type { Repository } from '../generated/prisma/client.js';
import { createLimiter } from './limiter.js';

const API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
/** Long enough for the steps of one user request, and too short to hide a lost installation for long. */
const CLIENT_REUSE_MS = 10 * 1000;
/** Tokens are valid for an hour. GitHub only recognizes an unchanged answer if the token is the same. */
const CHECK_CLIENT_REUSE_MS = 50 * 60 * 1000;

interface GitHubResponse<T> {
  status: number;
  body: T;
  /** Set if GitHub limits the rate of requests: how long it asks to wait. */
  rateLimitMs?: number;
  /** Identifies this answer, to ask later whether it changed. */
  etag?: string;
  /** The part of the requests per hour that is left, from 0 to 1. */
  remaining?: number;
}

/** GitHub gave no usable answer, so the caller cannot know whether access is allowed. */
export class GitHubUnavailableError extends Error {
  /** GitHub can ask for a longer delay than usual before the next request. */
  readonly retryAfterMs: number;

  constructor(message?: string, { retryAfterMs = 0, ...options }: ErrorOptions & { retryAfterMs?: number } = {}) {
    super(message, options);
    this.retryAfterMs = retryAfterMs;
  }
}

/** GitHub refused to write something, for example because the App lacks a permission. Trying again cannot help. */
export class GitHubRejectedError extends Error {}

/** Whether the App can use a repository. "unknown" means that GitHub gave no clear answer. */
export type AppAccess = 'available' | 'lost' | 'unknown';

/** A repository that the App can access, as GitHub currently names it. */
export interface InstalledRepository {
  githubId: string;
  installationId: string;
  owner: string;
  name: string;
  /** What the App may do in the repository. */
  permissions: Record<string, string>;
}

/** The pull request as GitHub reports it now, not as an event described it. */
export interface CurrentPullRequest {
  headSha: string;
  /** The latest commit of the branch that the pull request would merge into. */
  baseSha: string;
  /** Open and not a draft. */
  isEligible: boolean;
}

/** An open pull request in the list of a repository. */
export interface OpenPullRequest {
  number: number;
  headSha: string;
  isDraft: boolean;
}

/** The answer to the regular question what changed in a repository. */
export interface OpenPullRequests {
  /** Null if nothing changed since the answer with the given etag. */
  pullRequests: OpenPullRequest[] | null;
  etag: string | null;
  /** The part of the requests per hour that is left, from 0 to 1. */
  remaining: number;
}

/** What a pull request promises, in the words of its author. */
export interface PullRequestDescription {
  title: string;
  body: string;
  baseSha: string;
}

/** A file as GitHub describes it in a comparison. */
export interface ComparedFile {
  filename: string;
  previous_filename?: string;
  status: string;
  /** The number of added and removed lines. */
  changes: number;
  /** Missing if the diff is too large or not text. */
  patch?: string;
}

export interface Comparison {
  /** The last commit that both revisions have in common. */
  baseSha: string;
  headSha: string;
  files: ComparedFile[];
}

/** The files of one commit. */
export interface RevisionFiles {
  /** The size of each file in bytes, by path. */
  sizes: Map<string, number>;
  /** False if the repository has more files than GitHub lists. */
  isComplete: boolean;
  read(path: string): Promise<string>;
}

export interface LineSpan {
  start: number;
  end: number;
}

/** A comment on lines of the new version of a file. */
export interface InlineComment {
  id: string;
  body: string;
  path: string;
  /** Where the lines are now. Null if a later commit changed them. */
  lines: LineSpan | null;
}

/** What GitHub needs to find a repository, even after a rename. */
export type RepositoryIdentity = Pick<Repository, 'installationId' | 'githubId'>;

/** Reads GitHub data with a token limited to one repository. */
export class RepositoryClient {
  constructor(
    private readonly token: string,
    /** What the App may do in the repository. */
    readonly permissions: Readonly<Record<string, string>>,
  ) {}

  /**
   * Stop if the App lacks a permission. GitHub can answer 404 in that case,
   * which would otherwise look like a user without a grant.
   */
  requireAppPermission(name: string): void {
    if (!this.permissions[name]) {
      throw new GitHubUnavailableError(`The GitHub App installation lacks the "${name}" permission.`);
    }
  }

  /** Read one resource, or return null if GitHub reports that it does not exist. */
  async get<T>(path: string, missing = [404]): Promise<T | null> {
    const { status, body, rateLimitMs } = await request<T>('GET', path, this.token);
    if (missing.includes(status)) return null;
    if (status !== 200) {
      throw new GitHubUnavailableError(`GET ${path} returned HTTP ${status}.`, { retryAfterMs: rateLimitMs });
    }
    return body;
  }

  /** Read one resource if it changed. Return the answer as it is, for example with status 304 if it did not. */
  getIfChanged<T>(path: string, etag: string | null): Promise<GitHubResponse<T>> {
    return request<T>('GET', path, this.token, undefined, etag);
  }

  /** Create or change one resource, or return null if GitHub reports that it does not exist. */
  async send<T>(method: 'POST' | 'PATCH', path: string, content: object, missing = [404]): Promise<T | null> {
    const { status, body, rateLimitMs } = await request<T>(method, path, this.token, content);
    if (missing.includes(status)) return null;
    if (status !== 200 && status !== 201) {
      const message = `${method} ${path} returned HTTP ${status}.`;
      if (status < 500 && rateLimitMs === undefined) throw new GitHubRejectedError(message);
      throw new GitHubUnavailableError(message, { retryAfterMs: rateLimitMs });
    }
    return body;
  }

  /** Read every page of a list, so a grant on a later page is not missed. */
  async list<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const separator = path.includes('?') ? '&' : '?';
      const batch = await this.get<T[]>(`${path}${separator}per_page=${PAGE_SIZE}&page=${page}`);
      if (batch === null) throw new GitHubUnavailableError(`GET ${path} returned HTTP 404.`);
      items.push(...batch);
      if (batch.length < PAGE_SIZE) return items;
    }
  }
}

@Injectable()
export class GitHubApp {
  private readonly recentClients = new Map<string, { client: RepositoryClient; openedAt: number }>();
  private readonly checkClients = new Map<string, { client: RepositoryClient; openedAt: number }>();

  constructor(@Inject(CONFIG) private readonly config: BackendConfig) {}

  /** Find a repository by name, or return null if it does not exist or the App is not installed on it. */
  async findRepository(owner: string, name: string): Promise<InstalledRepository | null> {
    const path = `/repos/${owner}/${name}/installation`;
    const { status, body } = await request<{ id: number; permissions: Record<string, string> }>(
      'GET',
      path,
      this.createJwt(),
    );
    if (status === 404) return null;
    if (status !== 200) throw new GitHubUnavailableError(`GET ${path} returned HTTP ${status}.`);

    const installationId = String(body.id);
    const client = await this.openRepository(installationId, { repositories: [name] });
    const repo = await client?.get<{ id: number; name: string; owner: { login: string } }>(
      `/repos/${owner}/${name}`,
    );
    if (!repo) return null;
    return {
      githubId: String(repo.id),
      installationId,
      owner: repo.owner.login,
      name: repo.name,
      permissions: body.permissions,
    };
  }

  /** Return a client for one repository, or null if the App can no longer access it. */
  async openRepository(
    installationId: string,
    selection: { repository_ids: [number] } | { repositories: [string] },
  ): Promise<RepositoryClient | null> {
    const path = `/app/installations/${installationId}/access_tokens`;
    const { status, body } = await request<{ token: string; permissions: Record<string, string> }>(
      'POST',
      path,
      this.createJwt(),
      selection,
    );
    // 404: the App was uninstalled. 422: the installation no longer includes the repository.
    if (status === 404 || status === 422) return null;
    if (status !== 201) throw new GitHubUnavailableError(`POST ${path} returned HTTP ${status}.`);
    const client = new RepositoryClient(body.token, body.permissions);
    if ('repository_ids' in selection) {
      const key = `${installationId}/${selection.repository_ids[0]}`;
      this.recentClients.set(key, { client, openedAt: performance.now() });
    }
    return client;
  }

  /** Reuse the client that was opened moments ago, such as by the access check of the same request. */
  private async reuseRepository({ installationId, githubId }: RepositoryIdentity): Promise<RepositoryClient | null> {
    const recent = this.recentClients.get(`${installationId}/${githubId}`);
    if (recent && performance.now() - recent.openedAt < CLIENT_REUSE_MS) return recent.client;
    return this.openRepository(installationId, { repository_ids: [Number(githubId)] });
  }

  /** Ask GitHub whether an installation can still use a repository. A suspended one is "unknown". */
  async checkAccess(installationId: string, repositoryId: string): Promise<AppAccess> {
    try {
      const client = await this.openRepository(installationId, { repository_ids: [Number(repositoryId)] });
      return client ? 'available' : 'lost';
    } catch (error) {
      if (error instanceof GitHubUnavailableError) return 'unknown';
      throw error;
    }
  }

  /** Read what the App may do in a repository, or return null if it can no longer access it. */
  async readPermissions(repository: RepositoryIdentity): Promise<Readonly<Record<string, string>> | null> {
    return (await this.reuseRepository(repository))?.permissions ?? null;
  }

  /** Read a pull request. One that the App can no longer see is not eligible. */
  async readPullRequest(repository: RepositoryIdentity, number: number): Promise<CurrentPullRequest> {
    const client = await this.reuseRepository(repository);
    const found = await client?.get<{ state: string; draft: boolean; head: { sha: string }; base: { sha: string } }>(
      `/repositories/${repository.githubId}/pulls/${number}`,
    );
    if (!found) return { headSha: '', baseSha: '', isEligible: false };
    return {
      headSha: found.head.sha,
      baseSha: found.base.sha,
      isEligible: found.state === 'open' && !found.draft,
    };
  }

  /** Read what the author says about a pull request. Return null if the App can no longer see it. */
  async readDescription(repository: RepositoryIdentity, number: number): Promise<PullRequestDescription | null> {
    const client = await this.reuseRepository(repository);
    const found = await client?.get<{ title: string; body: string | null; base: { sha: string } }>(
      `/repositories/${repository.githubId}/pulls/${number}`,
    );
    return found ? { title: found.title, body: found.body ?? '', baseSha: found.base.sha } : null;
  }

  /**
   * Read what a revision changed since it left the base branch. Return null if a revision is gone.
   * GitHub's list of a pull request's files always describes the newest commit, so it is not used here.
   */
  async compare(repository: RepositoryIdentity, base: string, headSha: string): Promise<Comparison | null> {
    const client = await this.reuseRepository(repository);
    const found = await client?.get<{ merge_base_commit: { sha: string }; files: ComparedFile[] }>(
      `/repositories/${repository.githubId}/compare/${base}...${headSha}`,
    );
    return found ? { baseSha: found.merge_base_commit.sha, headSha, files: found.files } : null;
  }

  /** List the files of a commit, to read some of them. Return null if the commit is gone. */
  async listFiles(repository: RepositoryIdentity, sha: string): Promise<RevisionFiles | null> {
    const client = await this.reuseRepository(repository);
    const base = `/repositories/${repository.githubId}/git`;
    const found = await client?.get<{
      truncated: boolean;
      tree: { path: string; mode: string; type: string; sha: string; size: number }[];
      // GitHub answers 422 for a commit that it does not know.
    }>(`${base}/trees/${sha}?recursive=1`, [404, 422]);
    if (!client || !found) return null;

    // Leave out folders, submodules, and symbolic links. A link can point outside the repository.
    const files = found.tree.filter(({ type, mode }) => type === 'blob' && mode !== '120000');
    const blobs = new Map(files.map((file) => [file.path, file.sha]));
    return {
      sizes: new Map(files.map(({ path, size }) => [path, size])),
      isComplete: !found.truncated,
      async read(path) {
        // The ID is a hash of the content, so it cannot return another revision of the file.
        const blob = await client.get<{ content: string }>(`${base}/blobs/${blobs.get(path)}`);
        if (!blob) throw new GitHubUnavailableError('A listed file could not be read.');
        return Buffer.from(blob.content, 'base64').toString('utf8');
      },
    };
  }

  /** List the open pull requests that are not drafts, newest first. */
  async listReviewablePullRequests(
    repository: RepositoryIdentity,
  ): Promise<{ number: number; title: string }[]> {
    const client = await this.reuseRepository(repository);
    const open = await client?.list<{ number: number; title: string; draft: boolean }>(
      `/repositories/${repository.githubId}/pulls?state=open`,
    );
    return (open ?? []).filter(({ draft }) => !draft).map(({ number, title }) => ({ number, title }));
  }

  /**
   * List the open pull requests, with drafts, if they changed since an earlier answer. An unchanged answer does not
   * count towards GitHub's limit. Return null if the App can no longer access the repository.
   */
  async listChangedPullRequests(repository: RepositoryIdentity, etag: string | null): Promise<OpenPullRequests | null> {
    const key = `${repository.installationId}/${repository.githubId}`;
    // Every change of a pull request moves it to the first page, so one page is enough to notice it.
    const path = `/repositories/${repository.githubId}/pulls?state=open`;
    const firstPage = `${path}&sort=updated&direction=desc&per_page=${PAGE_SIZE}&page=1`;
    for (let attempt = 1; ; attempt++) {
      const known = this.checkClients.get(key);
      const isUsable = known && performance.now() - known.openedAt < CHECK_CLIENT_REUSE_MS;
      const client = isUsable
        ? known.client
        : await this.openRepository(repository.installationId, { repository_ids: [Number(repository.githubId)] });
      if (!client) {
        this.checkClients.delete(key);
        return null;
      }
      if (!isUsable) this.checkClients.set(key, { client, openedAt: performance.now() });

      const answer = await client.getIfChanged<ListedPullRequest[]>(firstPage, etag);
      const { status, body, rateLimitMs, remaining = 1 } = answer;
      if (status === 304) return { pullRequests: null, etag, remaining };
      if (status === 200) {
        // The order by change can shift between two pages, so read a long list in the order of creation.
        const found = body.length < PAGE_SIZE ? body : await client.list<ListedPullRequest>(path);
        const pullRequests = found.map(({ number, draft, head }) => ({ number, isDraft: draft, headSha: head.sha }));
        return { pullRequests, etag: answer.etag ?? null, remaining };
      }
      // An old token stops working when the installation changes. A new one tells whether access is lost.
      this.checkClients.delete(key);
      const isRefused = [401, 403, 404].includes(status) && rateLimitMs === undefined;
      if (!isUsable || !isRefused) {
        throw new GitHubUnavailableError(`GET ${path} returned HTTP ${status}.`, { retryAfterMs: rateLimitMs });
      }
    }
  }

  /** Find a comment that this App wrote on a pull request. Anyone can copy the marker, so the author counts too. */
  async findComment(repository: RepositoryIdentity, number: number, marker: string): Promise<string | null> {
    const client = await this.requireRepository(repository);
    const comments = await client.list<{
      id: number;
      body?: string;
      performed_via_github_app?: { id: number } | null;
    }>(`/repositories/${repository.githubId}/issues/${number}/comments`);
    const found = comments.find(
      ({ body, performed_via_github_app: app }) =>
        String(app?.id) === this.config.githubAppId && body?.startsWith(marker),
    );
    return found ? String(found.id) : null;
  }

  /** Comment on a pull request, and return the ID of the comment. */
  async createComment(repository: RepositoryIdentity, number: number, body: string): Promise<string> {
    const client = await this.requireRepository(repository);
    const path = `/repositories/${repository.githubId}/issues/${number}/comments`;
    const created = await client.send<{ id: number }>('POST', path, { body });
    if (!created) throw new GitHubRejectedError(`POST ${path} returned HTTP 404.`);
    return String(created.id);
  }

  /** Replace the text of a comment. Return false if the comment no longer exists. */
  async updateComment(repository: RepositoryIdentity, commentId: string, body: string): Promise<boolean> {
    const client = await this.requireRepository(repository);
    const path = `/repositories/${repository.githubId}/issues/comments/${commentId}`;
    return (await client.send('PATCH', path, { body })) !== null;
  }

  /** List the inline comments that apps wrote on a pull request. GitHub does not say which app. */
  async listInlineComments(repository: RepositoryIdentity, number: number): Promise<InlineComment[]> {
    const client = await this.requireRepository(repository);
    const comments = await client.list<{
      id: number;
      body: string;
      path: string;
      line: number | null;
      start_line: number | null;
      user: { type: string } | null;
    }>(`/repositories/${repository.githubId}/pulls/${number}/comments`);
    return comments
      .filter(({ user }) => user?.type === 'Bot')
      .map(({ id, body, path, line, start_line: startLine }) => ({
        id: String(id),
        body,
        path,
        lines: line === null ? null : { start: startLine ?? line, end: line },
      }));
  }

  /** Comment on lines of a revision, and return the ID. Return null if GitHub cannot show a comment there. */
  async createInlineComment(
    repository: RepositoryIdentity,
    number: number,
    headSha: string,
    { path, lines, body }: Omit<InlineComment, 'id'> & { lines: LineSpan },
  ): Promise<string | null> {
    const client = await this.requireRepository(repository);
    const url = `/repositories/${repository.githubId}/pulls/${number}/comments`;
    const content = {
      body,
      commit_id: headSha,
      path,
      line: lines.end,
      side: 'RIGHT',
      ...(lines.start < lines.end && { start_line: lines.start, start_side: 'RIGHT' }),
    };
    // GitHub answers 422 if the lines are not part of the diff.
    const created = await client.send<{ id: number }>('POST', url, content, [422]);
    return created && String(created.id);
  }

  private async requireRepository(repository: RepositoryIdentity): Promise<RepositoryClient> {
    const client = await this.reuseRepository(repository);
    if (!client) throw new GitHubUnavailableError('The App can no longer access the repository.');
    return client;
  }

  private createJwt(): string {
    return signAppJwt(this.config.githubAppId, this.config.githubAppPrivateKey);
  }
}

interface ListedPullRequest {
  number: number;
  draft: boolean;
  head: { sha: string };
}

export interface UserRepository {
  githubId: string;
  owner: string;
  name: string;
  isAdministered: boolean;
}

/**
 * List the repositories that a user can see and that the App is installed on. The user's own token makes GitHub leave
 * out everything else. This does not tell whether the user has the grant that Slopslap requires (FR-AUTH-002).
 */
export async function listUserRepositories(
  userToken: string,
): Promise<{ repositories: UserRepository[]; suspendedInstallations: string[] }> {
  const installations = await listWithUserToken<{ id: number; suspended_at: string | null }>(
    '/user/installations',
    'installations',
    userToken,
  );
  const repositories = await Promise.all(
    installations
      .filter((installation) => !installation.suspended_at)
      .map(({ id }) =>
        listWithUserToken<{ id: number; name: string; owner: { login: string }; permissions?: { admin: boolean } }>(
          `/user/installations/${id}/repositories`,
          'repositories',
          userToken,
        ),
      ),
  );
  return {
    repositories: repositories.flat().map(({ id, owner, name, permissions }) => ({
      githubId: String(id),
      owner: owner.login,
      name,
      isAdministered: permissions?.admin ?? false,
    })),
    suspendedInstallations: installations.filter((one) => one.suspended_at).map(({ id }) => String(id)),
  };
}

/** Read every page of a list that GitHub wraps in an object under the given key. */
async function listWithUserToken<T>(path: string, key: string, token: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const { status, body } = await request<Record<string, T[]>>(
      'GET',
      `${path}?per_page=${PAGE_SIZE}&page=${page}`,
      token,
    );
    const batch = body[key];
    if (status !== 200 || !batch) throw new GitHubUnavailableError(`GET ${path} returned HTTP ${status}.`);
    items.push(...batch);
    if (batch.length < PAGE_SIZE) return items;
  }
}

export function signAppJwt(appId: string, key: KeyObject): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  // Backdate iat by a minute to tolerate clock drift, as GitHub recommends.
  const claims = { iat: now - 60, exp: now + 300, iss: appId };
  const content = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${content}.${sign('RSA-SHA256', Buffer.from(content), key).toString('base64url')}`;
}

/** GitHub refuses more than 100 requests at once. Leave some for the other processes, such as the worker. */
const limitRequests = createLimiter(80);

async function request<T>(
  method: string,
  path: string,
  token: string,
  body?: object,
  etag?: string | null,
): Promise<GitHubResponse<T>> {
  return limitRequests(async () => {
    try {
      const response = await fetch(API + path, {
        method,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'slopslap',
          'x-github-api-version': '2022-11-28',
          ...(etag && { 'if-none-match': etag }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      const { status, headers } = response;
      const limit = Number(headers.get('x-ratelimit-limit'));
      return {
        status,
        // An unchanged answer has no body.
        body: (status === 304 ? undefined : await response.json()) as T,
        rateLimitMs: readRateLimit(response),
        etag: headers.get('etag') ?? undefined,
        remaining: limit > 0 ? Number(headers.get('x-ratelimit-remaining')) / limit : undefined,
      };
    } catch (cause) {
      throw new GitHubUnavailableError(`${method} ${path} failed.`, { cause });
    }
  });
}

/** GitHub also answers 403 if there were too many requests, so the status alone does not tell. */
function readRateLimit({ status, headers }: Response): number | undefined {
  if (status !== 403 && status !== 429) return undefined;
  const retryAfter = Number(headers.get('retry-after'));
  if (retryAfter > 0) return retryAfter * 1000;
  if (headers.get('x-ratelimit-remaining') === '0') {
    return Math.max(0, Number(headers.get('x-ratelimit-reset')) * 1000 - Date.now());
  }
  // GitHub recommends to wait at least a minute if it does not say how long.
  return status === 429 ? 60_000 : undefined;
}
