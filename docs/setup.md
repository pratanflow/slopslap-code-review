# Slopslap Development Setup

Run the dashboard, API, and worker from a clean checkout. No production credentials or Kubernetes cluster is needed.

## 1. Prerequisites

| Tool | Version | Check |
| --- | --- | --- |
| Git | Any recent version | `git --version` |
| Node.js | 26.x | `node --version` |
| pnpm | 12.30.1 | `pnpm --version` |
| Docker | Any recent version with Compose and BuildKit | `docker compose version` |

Installation stops with `ERR_PNPM_UNSUPPORTED_ENGINE` if the Node.js or pnpm version does not match.

[fnm](https://github.com/Schniz/fnm) can install the Node.js version named in `.node-version`. After installing fnm and enabling its [shell integration](https://github.com/Schniz/fnm#shell-setup), run these commands from the repository root:

```sh
fnm install
fnm use
npm install --global pnpm@12.30.1
```

Node.js 26 does not include Corepack, so install pnpm with npm as shown.

## 2. Install and check

```sh
git clone https://github.com/pratanflow/slopslap-code-review.git
cd slopslap-code-review
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm typecheck
pnpm test
pnpm build
```

`docker compose` starts PostgreSQL on port 5432 and Redis on port 6379. The API and worker tests recreate their own databases on that server, named `slopslap_test_api` and `slopslap_test_worker`, and never modify the development database. They use Redis databases 1 and 2, and development uses database 0. If Docker runs only inside WSL, run the `docker` commands there and keep that terminal open.

CI runs the same four `pnpm` commands. The dashboard build downloads the Geist font, so it needs network access.

## 3. Start the three processes

Create the API and worker configuration and apply the database migrations:

```sh
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
pnpm --filter @slopslap/backend db:deploy
```

Fill in the empty values in both files before starting the API and worker. Placeholder GitHub values are enough unless you need to sign in, but the private key must be a real key file. A placeholder OpenRouter key also works, but every review then fails after its code was sent to OpenRouter, so only review test repositories with it. To create a throwaway one, run `openssl genrsa -out <path> 2048`.

Build first, then use one terminal per process, each opened at the repository root. Press Ctrl+C to stop a process.

| Process | Command | Expected result |
| --- | --- | --- |
| API | `pnpm --filter @slopslap/api start` | <http://localhost:3000/health> returns `{"status":"ok"}` |
| Worker | `pnpm --filter @slopslap/worker start` | Logs `Waiting for reviews.`, then keeps running. It sends the code of accepted reviews to OpenRouter, which costs money. |
| Dashboard | `pnpm --filter @slopslap/web dev --port 3001` | <http://localhost:3001> shows the Slopslap home page |

The dashboard uses port 3001 here because the API and Next.js both default to 3000.

The dashboard reloads when its source changes. The API and worker run compiled code. After editing either one, run `pnpm build` and restart it.

## 4. Configuration

The API reads `apps/api/.env` and the worker reads `apps/worker/.env`, both created in step 3. Each stops at startup if a value is missing or invalid.

| Variable | Process | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | API | `3000` | HTTP port |
| `DATABASE_URL` | API, worker | None, required | PostgreSQL connection URL |
| `REDIS_URL` | API, worker | None, required | Redis connection URL for the review queue |
| `API_URL` | API, dashboard | Required by the API. The dashboard defaults to `http://localhost:3000`. | Public origin of the API, without a path |
| `WEB_URL` | API | None, required | Public origin of the dashboard, the only site allowed to call the API from a browser |
| `BETTER_AUTH_SECRET` | API | None, required | Signs session cookies and encrypts GitHub tokens. At least 32 characters. |
| `GITHUB_CLIENT_ID` | API | None, required | Client ID of the GitHub App |
| `GITHUB_CLIENT_SECRET` | API | None, required | Client secret of the GitHub App |
| `GITHUB_APP_ID` | API, worker | None, required | App ID of the GitHub App |
| `GITHUB_APP_PRIVATE_KEY_PATH` | API, worker | None, required | Path to the GitHub App's private key file. Keep the file outside the repository. |
| `GITHUB_WEBHOOK_SECRET` | API | None, required | Verifies that a webhook came from GitHub. Must match the secret in the GitHub App settings. At least 32 characters. |
| `OPENROUTER_API_KEY` | Worker | None, required | Pays for the requests to the model. Set a spending limit for the key. |
| `REVIEW_MODEL` | Worker | None, required | Model that finds and verifies claims, as named by OpenRouter. If none of its endpoints meets the [privacy rules](requirements.md#nfr-sec-006--protect-repository-content-during-external-inference), reviews fail and no code is sent. |
| `OPERATOR_GITHUB_IDS` | API | Empty, so nobody | Numeric GitHub user IDs, separated by commas, of the people who may open the queue monitor at `/operations/queues`. This gives no access to repositories. |

A variable set in the shell overrides the file. Git and Docker builds ignore `.env` files. Never put a real secret in `.env.example`.

## 5. Run the Docker images

This step is optional for local development. CI builds the same images and runs the same smoke test. Run the commands in a POSIX shell with access to Docker, such as WSL on Windows.

```sh
for target in api worker web; do
  docker build --target "$target" -t "slopslap-$target:dev" .
done
sh scripts/docker-smoke.sh dev
```

The smoke test uses ports 13000 and 13001. It prints five `ok:` lines and removes its containers when it finishes.

## 6. Add a test

Put tests in the `test/` directory of the app they cover, in a file ending in `.spec.ts` or `.spec.tsx`. To run one app's tests, use its package name, for example `pnpm --filter @slopslap/api test`.

When a test covers an acceptance criterion, start its `describe` title with the requirement ID from [requirements.md](requirements.md):

```ts
describe('FR-AUTH-002: repository dashboard access', () => {
  it('rejects a user who has lost access to the repository', () => {
    // ...
  });
});
```

To find the tests for a requirement:

```sh
git grep "FR-AUTH-002" -- apps
```

- **Fixing a defect?** Add a test that fails before the fix and passes after it.
- **Cannot automate the check?** Document repeatable steps and the expected outcome under the same requirement ID.
- **Need time, GitHub, or a model response?** Use a controlled clock and scripted responses. Routine tests must not need credentials or paid inference.

These rules come from [NFR-MAINT-001](requirements.md#nfr-maint-001--keep-requirements-and-tests-traceable) and [NFR-MAINT-002](requirements.md#nfr-maint-002--make-behavior-repeatable-without-live-services).

## 7. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `ERR_PNPM_UNSUPPORTED_ENGINE` | Run `fnm use` at the repository root, then check `node --version` and `pnpm --version`. |
| `fnm` or `pnpm` is not found after installation | Close every terminal and restart the editor so they pick up the new `PATH`. |
| `PostgreSQL is not reachable` | Run `docker compose up -d --wait`. On WSL, keep a WSL terminal open, because WSL stops its containers when it goes idle. |
| `Redis is unavailable` in the API log | Run `docker compose up -d --wait`. Accepted reviews stay in PostgreSQL and are queued when Redis returns. |
| `DATABASE_URL is required` | Create `apps/api/.env` and `apps/worker/.env` as shown in step 3. |
| `EADDRINUSE` | Another process is using the port. Stop it, or change `PORT` for the API or `--port` for the dashboard. |
| `Cannot find module` for `dist/main.js` | Run `pnpm build` first. |

## 8. M01 evidence

CI results recorded for [M01](roadmap.md#m01--a-contributor-can-run-the-project-from-a-clean-checkout). The links require access to the repository.

| Check | Result |
| --- | --- |
| [Type checks, tests, build, and image smoke tests on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/50992936993) | Passed on 2026-12-22 |
| [Deliberately failing test](https://github.com/pratanflow/slopslap-code-review/actions/runs/50758561529) | Failed at `pnpm test` on 2026-12-21. The build step did not run. |

## 9. M02 evidence

Results recorded for [M02](roadmap.md#m02--a-signed-in-user-can-access-only-authorized-repository-data) on 2026-12-24. The links require access to the repository.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/51578746221) covers these results with scripted GitHub responses. It applies every migration to an empty database first.

| Result | Tests |
| --- | --- |
| Migrations apply to an empty database | `apps/api/test/setup-database.ts` |
| Sign-out, expiry, and altered cookies end access | `apps/api/test/auth.spec.ts` |
| Forged sign-in callbacks and cross-site sign-out requests are rejected | `apps/api/test/auth.spec.ts` |
| A user with access to repository A cannot read B through a direct request | `apps/api/test/repository-access.spec.ts` |
| Revoking the last grant denies the next request during an active session | `apps/api/test/repository-access.spec.ts` |

### Checks against GitHub

These manual checks used a test organization with default organization permission set to Read.

| Check | Result |
| --- | --- |
| Team and direct grants | A member with a Write grant through a team or directly received write access. |
| Default organization access | The same member received no access to a public or a private repository without a grant. |
| Public visibility | A user outside the organization received no access to a public repository. |
| Revoked access | After the member's direct grant was removed, the next check returned no access. |
| App not installed | The API returned 404 for a repository that the installation does not include, even to its owner. |
| Client secret rotation | GitHub accepted the new secret and rejected the deleted one. Sign-in worked with the new secret. |
| Private key rotation | GitHub accepted the new key and rejected the deleted one. Access checks worked with the new key. |

To repeat the permission checks, run `scripts/github-permission-probe.mjs` with a GitHub App installed on test repositories.

Not checked against GitHub: nested teams and repositories owned by a personal account.

## 10. M03 evidence

Results recorded for [M03](roadmap.md#m03--an-administrator-can-connect-a-repository-and-receive-trusted-events) on 2026-12-25. The links require access to the repository.

### Verified GitHub App settings

| Setting | Value |
| --- | --- |
| Repository permissions | Read: administration, contents, metadata. Read and write: pull requests. |
| Organization permissions | Read: members |
| Account permissions | Read: email addresses |
| Event subscriptions | None. GitHub sent `installation_repositories` events without a subscription. |

Pull request events are not used yet and will need a subscription.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/51780260072) covers these results with scripted GitHub responses. The recovery test in that run restored a repository at hour 696. It now uses hour 719.

| Result | Tests |
| --- | --- |
| An administrator connects and inspects a repository | `apps/api/test/repository-connections.spec.ts` |
| An altered webhook is rejected | `apps/api/test/webhook.spec.ts` |
| Repeated deliveries produce one accepted event | `apps/api/test/webhook.spec.ts`, `apps/api/test/installation-events.spec.ts` |
| Disconnecting a repository stops access at once | `apps/api/test/repository-connections.spec.ts` |
| Removing the App disconnects only the affected repositories | `apps/api/test/installation-events.spec.ts` |
| Recovery works at hour 719. Data is deleted at hour 720. | `apps/api/test/repository-connections.spec.ts`, `apps/api/test/expired-repositories.spec.ts` |
| An old removal event does not disconnect a restored repository | `apps/api/test/installation-events.spec.ts` |

### Checks against GitHub

These manual checks used events that GitHub sent to a local API through a temporary tunnel. Three repositories were connected.

| Check | Result |
| --- | --- |
| Missing signature | A delivery sent before the webhook secret was set returned 401 and was not recorded. The same delivery was accepted after the secret was set. |
| Repository removed from the App | The API disconnected that repository when the event arrived. The other two stayed connected. |
| Repeated delivery | GitHub sent the same removal again. The API reported a duplicate, and the disconnection time did not change. |
| Restored connection | After the App was added back, an administrator reconnected the repository from the dashboard. It kept the same record. |
| Late removal event | A removal event failed while the API was stopped. The App was added back, and GitHub then sent the event again. The API accepted it and left the repository connected. |

Not checked against GitHub: uninstalling or suspending the App.

Known gap: if a removal event never arrives, the repository stays connected and its 720-hour recovery window does not start. GitHub does not resend failed deliveries on its own. Access to the repository's data still depends on a fresh permission check.

## 11. M04 evidence

Results recorded for [M04](roadmap.md#m04--accepted-reviews-survive-interruptions) on 2026-12-26. The links require access to the repository. Reviews are scripted until M06: they read no code and produce no report.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/51913180771) covers these results with scripted GitHub responses, except queue monitoring, which was added later.

| Result | Tests |
| --- | --- |
| Ready pull requests start at once and drafts wait | `apps/api/test/pull-request-events.spec.ts` |
| Pushes at seconds 0, 20, and 55 are due once at second 115, despite a duplicate at second 90 | `apps/api/test/pull-request-events.spec.ts` |
| A manual request replaces the timer, and a repeated one returns the active review | `apps/api/test/manual-reviews.spec.ts` |
| Reviews survive a Redis outage, a lost job, and an interrupted worker | `apps/api/test/review-queue.spec.ts` |
| Workers that receive the same review run it once | `apps/worker/test/worker.spec.ts` |
| A review fails after three attempts | `apps/worker/test/worker.spec.ts`, `apps/api/test/review-queue.spec.ts` |
| Only operators can open the queue monitor, and they cannot change the queue | `apps/api/test/queue-board.spec.ts` |

### Checks against GitHub

These manual checks used one test pull request. GitHub sent its events to a local API through a temporary tunnel. The App was subscribed to pull request events for this test. Some checks replaced the scripted review with one that was slow or always failed. Times are UTC.

| Check | Result |
| --- | --- |
| Three pushes | Commits at 07:19:24, 07:19:44, and 07:20:19 led to one review, of the last commit. It was accepted at 07:21:22. |
| Repeated delivery | GitHub sent a push event again. The deadline did not change. |
| Draft | A push to a draft at 07:21:35 started nothing. The review was accepted at 07:22:53, 5 seconds after the pull request was marked ready. |
| Manual request during the delay | A push set a deadline of 07:24:20. A manual request at 07:23:47 started the review and cleared the deadline. No second review followed. |
| Repeated manual request | 20 requests led to one review. The other 19 replies named the review that was already running. |
| Interrupted worker | The worker was killed at 07:25:22. Another worker resumed the review at 07:26:19, after 57 seconds, and completed it on attempt 2. |
| Redis stopped | A review requested at 07:27:15, while Redis was stopped, was accepted. Redis started at 07:27:30. The review started at 07:27:34 and ran once. |
| Cancellation | A push arrived during a review. The review was cancelled at 07:28:45.9, and the worker stopped at 07:28:47.0. |
| Retry exhaustion | Attempts at 07:29:47, 07:29:59, and 07:30:45 failed. The review was then marked as failed. |

### Acknowledgement times

These small samples came from a development computer, so they do not establish compliance. Both operations wait for GitHub's API before they reply.

| Operation | Target | Sample | Result |
| --- | --- | --- | --- |
| Webhook (NFR-PERF-003) | P95 at most 2 seconds | 9 deliveries, timed by GitHub and including the network and tunnel | 1.0 to 2.1 seconds. One took more than 2 seconds. |
| Manual request (NFR-PERF-004) | P95 at most 1 second | 20 requests in a row, timed by the browser | Median 1.2 seconds, P95 1.6 seconds. **Target not met.** |

Repeat both measurements under the early beta workload in the deployment environment.

## 12. M05 evidence

Results recorded for [M05](roadmap.md#m05--a-review-can-retrieve-evidence-for-the-correct-revision) on 2026-12-26. The links require access to the repository, except the public test pull request. Reviews are scripted until M06: they receive the code and do nothing with it.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/51951951350) covers these results with scripted GitHub responses, except the release from memory, which was added later. All tests are in `apps/worker/test`.

| Result | Fixture or test |
| --- | --- |
| A guard in another file is retrieved | `ts-guard-in-another-file` and `py-guard-in-another-file` in `review-input.spec.ts` |
| A synthetic credential stays outside the input | `ts-credential-in-diff` in `review-input.spec.ts`, and `secrets.spec.ts` |
| An unrelated private repository stays outside the input | `repository-isolation.spec.ts` |
| A missing dependency is recorded as a coverage gap | `review-input.spec.ts` |
| A review reads only its accepted revision | `change.spec.ts`, `worker.spec.ts` |
| A changed head cancels a review before it starts | `worker.spec.ts` |
| The code is released from memory after completion, cancellation, failure, and before a retry | `worker.spec.ts` |

### Checks against GitHub

A local worker read a [test pull request](https://github.com/slopslap-perm-lab/perm-direct/pull/2) with synthetic data. The reviews were started directly, without webhooks. Times are UTC.

| Check | Result |
| --- | --- |
| Guard in another file | The change in `src/pay.ts` was reviewed together with the unchanged `src/guard.ts`. |
| Missing dependency | The import of `./missing.js` was recorded as a gap. |
| Credentials | Neither synthetic value reached the input. `.env` was skipped, and the password in `src/pay.ts` became `[REDACTED]`. Both were recorded as gaps. |
| Later commit | Commit `f3293cb` was pushed at 13:13:13. Reading commit `8ae98f3` afterwards did not return its code. |
| Changed head | A review of `8ae98f3` that had not started was cancelled without an attempt. |
| Unrelated private repository | GitHub answered 404 to the token of `perm-direct`. The token of the private repository itself could read it. |

### Limits

- Redaction recognizes common formats and names. It cannot find every credential.
- Only files that the change imports directly are read. Code that calls the change is not found.
- Imports are followed in TypeScript, JavaScript, and Python. Workspace packages and custom path aliases count as external.
- Coverage gaps are not saved or shown yet.

Live reviews read selected files ([ADR 0015](adr/0015-selective-retrieval-for-live-reviews.md)). Offline evaluation keeps full clones ([ADR 0011](adr/0011-full-clones-for-offline-review.md)).
