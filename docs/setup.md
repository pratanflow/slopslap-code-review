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

Fill in the empty values in both files before starting the API and worker. Placeholder GitHub values are enough unless you need to sign in, but the private key must be a real key file. To create a throwaway one, run `openssl genrsa -out <path> 2048`.

Build first, then use one terminal per process, each opened at the repository root. Press Ctrl+C to stop a process.

| Process | Command | Expected result |
| --- | --- | --- |
| API | `pnpm --filter @slopslap/api start` | <http://localhost:3000/health> returns `{"status":"ok"}` |
| Worker | `pnpm --filter @slopslap/worker start` | Logs `Waiting for reviews.`, then keeps running. It marks reviews as completed without reading any code yet. |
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
