# Slopslap Development Setup

Run the dashboard, API, and worker from a clean checkout. No production credentials or Kubernetes cluster is needed.

This guide is for development. To use Slopslap, read [how to install it](install.md).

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

The dashboard build downloads the Geist font, so it needs network access.

CI only runs what a change can affect. `scripts/ci-changes.sh` has the rules.

| Change | What runs |
| --- | --- |
| Documentation | Nothing |
| A package | The same `pnpm` commands for this package and those that depend on it, and the images |
| `deploy/linux` or its test | The installer test |
| `deploy/kubernetes` or its scripts | The release to Kubernetes |
| `Dockerfile` | The images, the installer test, and the release to Kubernetes |
| The workflow itself | Everything |

After a merge, nothing runs again if a branch with exactly the same files has passed. Everything runs once a week, and with **Run workflow** on GitHub.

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
| Worker | `pnpm --filter @slopslap/worker start` | Logs a line with `Waiting for reviews.`, then keeps running. It sends the code of accepted reviews to OpenRouter, which costs money. |
| Dashboard | `pnpm --filter @slopslap/web dev --port 3001` | <http://localhost:3001> shows the Slopslap home page |

The dashboard uses port 3001 here because the API and Next.js both default to 3000.

The dashboard reloads when its source changes. The API and worker run compiled code. After editing either one, run `pnpm build` and restart it.

## 4. Configuration

The API reads `apps/api/.env` and the worker reads `apps/worker/.env`, both created in step 3. Each stops at startup if a value is missing or invalid, or if it would send data unencrypted over another network.

| Variable | Process | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | API | `3000` | HTTP port |
| `DATABASE_URL` | API, worker | None, required | PostgreSQL connection URL. A server on another network needs `?sslmode=verify-full`. |
| `REDIS_URL` | API, worker | None, required | Redis connection URL for the review queue. A server on another network needs `rediss://`. |
| `API_URL` | API, dashboard | Required by the API. The dashboard defaults to `http://localhost:3000`. | Public origin of the API, without a path |
| `WEB_URL` | API, worker | None, required | Public origin of the dashboard. Only this site may call the API from a browser, and summaries on GitHub link to it. With `localhost`, the links work only on your own computer. |
| `BETTER_AUTH_SECRET` | API | None, required | Signs session cookies and encrypts GitHub tokens. At least 32 characters. |
| `INSTALLATION_KEY` | API, worker | Empty | Lets you [set up GitHub and the AI in the browser](#set-up-in-the-browser). The variables for the GitHub App and the AI then have no effect. Encrypts the secrets that setup saves. At least 32 characters, and the same in both. |
| `SETUP_CODE` | API | None, required with `INSTALLATION_KEY` | Proves in the browser that the server is yours. At least 20 characters. |
| `GITHUB_CLIENT_ID` | API | None, required | Client ID of the GitHub App |
| `GITHUB_CLIENT_SECRET` | API | None, required | Client secret of the GitHub App |
| `GITHUB_APP_ID` | API, worker | None, required | App ID of the GitHub App |
| `GITHUB_APP_PRIVATE_KEY_PATH` | API, worker | None, required | Path to the GitHub App's private key file. Keep the file outside the repository. |
| `GITHUB_WEBHOOK_SECRET` | API | Empty, so no webhooks | Verifies that a webhook came from GitHub. Must match the secret in the GitHub App settings. At least 32 characters. |
| `REVIEW_AI` | Worker | `openrouter` | What asks the model: `openrouter`, or an [installed AI tool](#review-with-an-installed-ai-tool), `claude-code` or `codex` |
| `OPENROUTER_API_KEY` | Worker | None, required for `openrouter` | Pays for the requests to the model. Set a spending limit for the key. |
| `REVIEW_MODEL` | Worker | None, required | Model that finds and verifies claims, as named by OpenRouter or the installed tool. At OpenRouter, if none of its endpoints meets the [privacy rules](requirements.md#nfr-sec-006--protect-repository-content-during-external-inference), reviews fail and no code is sent. |
| `RECORDER_IMAGE` | Worker | Empty, so code under review never runs | Docker image that [records defects](#record-defects) |
| `OPERATOR_GITHUB_IDS` | API | Empty, so nobody | Numeric GitHub user IDs, separated by commas, of the people who may open the queue monitor at `/operations/queues` and [follow reviews](#follow-a-review). This gives no access to repositories. |
| `RESEND_API_KEY` | API | Empty, so no emails | Sends [alerts](#get-alerts-by-email) with Resend. Set it together with the next two. |
| `ALERT_EMAIL_FROM` | API | Empty | Sender of the alerts, such as `Slopslap <alerts@example.com>`. |
| `ALERT_EMAIL_TO` | API | Empty | Addresses that get the alerts, separated by commas. |

The worker writes comments on every pull request that it reviews, so connect only repositories where that is welcome. The GitHub App needs write access to pull requests for this.

A variable set in the shell overrides the file. Git and Docker builds ignore `.env` files. Never put a real secret in `.env.example`.

### Set up in the browser

Instead of creating the GitHub App by hand, you can let the dashboard guide you. If you used the [installer](install.md), start with step 3.

1. Set `INSTALLATION_KEY` in both `.env` files to the same value, and `SETUP_CODE` in `apps/api/.env`. Generate each like `BETTER_AUTH_SECRET`.
2. Start all three processes and open <http://localhost:3001>. The dashboard shows the first step.
3. Open the setup link: the address of the dashboard with `/setup#code=` and the value of `SETUP_CODE`. This browser can then continue for one hour. After that, open it again.
4. Continue with GitHub. GitHub asks you to confirm a new GitHub App, and sends its keys to the API. If you have an App already, enter its values instead. You are then signed in, and become the operator. Only one person can, and the setup link stops working.
5. Choose Claude Code, Codex, or OpenRouter, and a model from the list. If a tool is missing, the dashboard installs it with the installer of its maker and opens its sign-in page. Read who gets the code, and agree. Slopslap then tests the model and uses it.
6. Choose the repositories on GitHub, and then in Slopslap.

The sign-in page of a tool sends its answer to `localhost`, so the browser must run on the machine of the worker. This includes Windows with WSL. Otherwise, sign in with a terminal on that machine. The dashboard notices it.

Setup continues at the first open step if you close the page. The operator can change the AI later under **AI**. A change applies to the next review. `OPERATOR_GITHUB_IDS` adds more operators.

Slopslap [asks GitHub about once a minute](#how-slopslap-notices-changes) what changed, so it needs no public address. If the API has one with HTTPS, step 4 offers to switch on webhooks, which report changes at once.

Keep `INSTALLATION_KEY` in a safe place, but not next to the backups. Without it, a restored database cannot be used, and the API and the worker stop at startup.

### How Slopslap notices changes

About once a minute, the API asks GitHub for the open pull requests of each connected repository. New pull requests and drafts that become ready are reviewed at once. After a push, the review waits 60 seconds for more pushes. This check always runs. With webhooks, it finds what a lost webhook did not report.

- Pull requests that were already open when you connected the repository are not reviewed by themselves. Their next push is. You can also request a review in the dashboard.
- If Slopslap was stopped, it finds the changes after the next start.
- If the App loses access to a repository, the check disconnects it.
- If less than a fifth of GitHub's requests per hour is left, the check runs every five minutes.

To use webhooks without setup in the browser, set `GITHUB_WEBHOOK_SECRET`.

### Follow a review

The API and the worker write one JSON object per line. Error messages are left out, because they can contain code or credentials.

Every answer of the API has an `X-Request-Id` header. GitHub shows it for each webhook under the App's recent deliveries. All events that the request caused have the same `requestId`, also in the worker.

An operator who is signed in to the dashboard can open these addresses of the API. They never show a repository or a finding.

| Address | Shows |
| --- | --- |
| `/operations/reviews?requestId=<id>` | The reviews that a request led to |
| `/operations/reviews/<id>` | One review. Its ID is the job ID in the queue monitor. |
| `/operations/reviews` | The last 20 reviews in which a step failed |
| `/operations/metrics?days=30` | Outcomes, times, failures, tokens, and charges of up to 90 days |
| `/operations/pull-requests?days=30` | Totals of each pull request that had a review in this time |
| `/operations/alerts` | The last 20 alerts |
| `/operations/availability` | Availability of the current month |
| `/operations/audit` | Sign-ins, refused access, and changes of connections. Add `?after=<id>` with the ID of the last event to get older ones. |

The dashboard shows the same data at <http://localhost:3001/operations>. Only operators have a link to it in the account menu. Days are in UTC.

### Review with an installed AI tool

The worker can ask Claude Code or Codex instead of OpenRouter. It starts the command of the user who runs the worker, so it uses their account and the limit of their plan. [ADR 0021](adr/0021-use-installed-ai-tools.md) explains the rules.

**Read this first.** Slopslap cannot enforce zero data retention for these tools. The terms and settings of your own account decide how long the provider keeps the code, and whether it is used for training. It is also not confirmed yet that the providers allow automatic reviews with a subscription. Only use it for code of your own, or with the permission of its owner.

1. Install [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://github.com/openai/codex) on the machine that runs the worker, and sign in. In a container, the worker cannot see it.
2. With [setup in the browser](#set-up-in-the-browser), choose the tool there. Otherwise set `REVIEW_AI` to `claude-code` or `codex`, and `REVIEW_MODEL` to a name that the tool knows, and restart the worker.

The worker gives the tool no tools of its own, no settings of the user, and none of the secrets in `.env`. It starts at most four processes at the same time. If a plan reaches its limit, the review waits. Claude Code says until when, and for Codex the worker waits two and a half hours. After three attempts, the review ends with what it has.

| Message on the operations page | Likely cause |
| --- | --- |
| The AI provider refused the request | The tool is not installed or not signed in, the version is too old, or it does not know the model. |
| The model did not answer | The limit of the plan is reached, or the provider is busy. |

Usage shows tokens but no cost. A file `AGENTS.md` in the Codex folder of the user is still read, because Codex has no setting against it.

### Get alerts by email

The API creates an alert if no provider of the model meets the privacy rules, or if an interrupted review did not continue or end within five minutes. Alerts appear on the operations page. To get them by email as well:

1. Sign up at [Resend](https://resend.com) and create an API key with the permission "Sending access".
2. Set `RESEND_API_KEY`, `ALERT_EMAIL_FROM`, and `ALERT_EMAIL_TO` in `apps/api/.env`. The sender needs a domain that you verified at Resend. To try it without one, use `onboarding@resend.dev`, which only reaches the address of your Resend account.
3. Restart the API, open the operations page, and choose **Send a test email**.

The first alert is sent within about a minute. Later ones are collected and sent at most every 15 minutes. An email holds the time, the step, the reason, and a link to the review, but no repository, code, or finding.

### Measure the availability

Set `API_URL` in `apps/worker/.env`. Once a minute, the worker opens the dashboard and calls `/health/ready` of the API, which reads a session and a review, and saves a review request that it undoes. `/health/ready` needs no sign-in and replies with 503 if something fails, so an outside monitor can use it too.

### Expiry of operational records

The API deletes expired records once a minute. Traces and alerts last 14 days. Daily numbers, availability checks, and security events last 90 days. Whatever collects the logs from standard output must delete them after 30 days.

### Back up the database

A backup is one encrypted file. The server only needs the public key, so a stolen backup or server does not reveal the content of the backups.

1. Create the keys once, in an existing directory outside the repository. Use absolute paths in all of these commands.

   ```sh
   BACKUP_PASSPHRASE=<passphrase> pnpm --filter @slopslap/backend db:backup-keys <directory>
   ```

2. Move `backup-private.pem` and its passphrase to a safe place without backups. Without them, nobody can restore a backup.
3. Save a backup. Repeat this every day, for example with cron. The command deletes its own files in this directory after 14 days.

   ```sh
   BACKUP_PUBLIC_KEY_PATH=<path>/backup-public.pem pnpm --filter @slopslap/backend db:backup <directory>
   ```

To restore a backup, create an empty database, stop the API and the worker, and run:

```sh
DATABASE_URL=<new database> BACKUP_PRIVATE_KEY_PATH=<path>/backup-private.pem BACKUP_PASSPHRASE=<passphrase> pnpm --filter @slopslap/backend db:restore <file>
DATABASE_URL=<new database> pnpm --filter @slopslap/backend db:deploy
```

Then start the API and the worker with the new `DATABASE_URL`. Everybody must sign in again. A repository that was disconnected after the backup is connected again, so disconnect it once more. Open pull requests that changed after the backup are reviewed again, which costs a review each. Their summaries on GitHub are updated, not repeated.

The commands run `pg_dump` and `pg_restore`, which must be at least as new as the server. To use the ones in the Docker container, set `BACKUP_POSTGRES_CONTAINER` to its name, such as `slopslap-code-review-postgres-1`. In PowerShell, set each variable with `$env:NAME = '...'` first.

### Recover from a failure

| Failure | What Slopslap does by itself | What an operator does |
| --- | --- | --- |
| The worker stops | Another worker continues its reviews within two minutes. | Start a worker. |
| Redis is down or lost its data | Accepted reviews stay in PostgreSQL and are queued again. | Start Redis. |
| OpenRouter or GitHub is down | Reviews are tried again, up to three attempts. Then they end as failed or partial. | Wait until the service works, then request the review again in the dashboard. It continues with the saved results. |
| No provider meets the privacy rules | No code is sent. An alert names the review. | Choose another `REVIEW_MODEL` and restart the worker. |
| The API is down | Reviews start later. GitHub does not send the webhooks again. | Start the API. The regular check finds the changes within about a minute. |
| The database is lost | Nothing | [Restore a backup](#back-up-the-database). |

## 5. Run the Docker images

This step is optional for local development. CI builds the same images and runs the same smoke test if a package changed. Run the commands in a POSIX shell with access to Docker, such as WSL on Windows.

```sh
for target in api worker web operations; do
  docker build --target "$target" -t "slopslap-$target:dev" .
done
sh scripts/docker-smoke.sh dev
```

The smoke test uses ports 13000 and 13001. It prints five `ok:` lines and removes its containers when it finishes. The image `slopslap-operations` migrates, backs up, and restores the database.

### Try a release in Kubernetes

With [kind](https://kind.sigs.k8s.io/) and [kubectl](https://kubernetes.io/docs/tasks/tools/), the same images run in a local cluster. No account or cloud provider is needed.

```sh
sh scripts/kubernetes-test.sh
```

The script creates the cluster `slopslap-test`, releases Slopslap to it, checks the result, and deletes the cluster. If the cluster exists already, the script uses and keeps it. No other cluster is changed.

To rehearse releases and failures as well, run `pnpm install` and `pnpm build`, and then:

```sh
sh scripts/kubernetes-test.sh --rehearse
```

While simulated reviews run, this releases a version with a new migration, rolls it back, kills all workers, and restores a backup into a new database. It takes about four minutes more and costs nothing. CI runs it if the files for Kubernetes changed, and once a week.

### Publish a release

Installations only offer an update after a [GitHub release](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository) is published ([ADR 0023](adr/0023-update-from-the-dashboard.md)). Wait until CI has passed on `main`, and create the release from that commit with a new tag, such as `v0.2.0`. The title and the notes appear in the dashboard as plain text. Drafts and pre-releases are not offered.

If a version changes the files of systemd in `deploy/linux/slopslap.sh`, say in the notes that it needs `slopslap update` in a terminal.

### Deploy to Kubernetes

The hosting for the beta is not chosen yet. [ADR 0019](adr/0019-kustomize-and-migration-first-releases.md) explains how releases work. Every environment is an overlay of [`deploy/kubernetes/base`](../deploy/kubernetes/base), like [`local`](../deploy/kubernetes/local), and provides:

| Object | Content |
| --- | --- |
| Namespace | With the label `pod-security.kubernetes.io/enforce=restricted` |
| ConfigMap `slopslap` | `API_URL`, `WEB_URL`, `GITHUB_APP_ID`, `REVIEW_MODEL`, and optionally `OPERATOR_GITHUB_IDS`, `ALERT_EMAIL_FROM`, and `ALERT_EMAIL_TO`. If they change, the next release restarts the apps. |
| Secret `slopslap-storage` | `DATABASE_URL`, `REDIS_URL` |
| Secret `slopslap-api` | `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, and optionally `RESEND_API_KEY` |
| Secret `slopslap-worker` | `OPENROUTER_API_KEY` |
| Secret `slopslap-github-app` | The file `private-key.pem` |
| ConfigMap `slopslap-backup` | The file `backup-public.pem` from [Back up the database](#back-up-the-database) |
| Images | The version of each of the four images |

Create the secrets with `kubectl create secret`, and never save them in the repository. After changing one, restart the apps with `kubectl rollout restart deployment`.

```sh
sh scripts/release.sh <overlay directory>
```

The command migrates the database, replaces the apps one by one, and waits until they are ready. If the migration fails, the running version stays. It changes the cluster that `kubectl` is connected to, so check `kubectl config current-context` first.

Old and new containers run together during a release. The cluster needs free processors and memory for at least one more container of each app: 0.45 processors and 1 GiB. Otherwise the release waits and fails after 10 minutes.

**Roll back.** Release the overlay of the earlier version. Migrations stay, so this works only if they kept the earlier version working.

**Backups.** The CronJob `backup` saves an encrypted backup every day at 03:17 UTC in the volume `backups`. To save one now, for example before a release:

```sh
kubectl -n <namespace> create job backup-now --from cronjob/backup
kubectl -n <namespace> logs -f job/backup-now
```

The log ends with the name of the file. Nobody is told if a backup fails, so check `kubectl get jobs` until monitoring exists.

**Restore.** Create an empty database, and run this where you keep the private key:

```sh
DATABASE_URL=<new database> BACKUP_PASSPHRASE=<passphrase> sh scripts/restore.sh <namespace> <file name> <path>/backup-private.pem
```

The command stops the API and the worker, restores the backup, and starts them with the new database. The private key is in the cluster only during this time. Everything since the backup is lost, and everybody must sign in again.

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

### Check with a real model

This check is not part of `pnpm test` or CI. It sends synthetic code to the model in `REVIEW_MODEL` and needs a working `OPENROUTER_API_KEY`, network access, and the local PostgreSQL. One run with Claude Haiku 5.5 took about a minute and a half and cost less than $0.02.

```sh
pnpm --filter @slopslap/worker check:live
```

The check fails if a privacy rule, the assessment limit, or the recorded cost is wrong, if the model confirms a planted false claim, or if it takes a different problem for one that was dismissed. Other judgments of the model can vary. They are printed with `asExpected` and do not fail the check. Behind a proxy, also set `NODE_USE_ENV_PROXY=1`.

### Record defects

The worker can run the code of a confirmed defect in a container and record what happens ([ADR 0024](adr/0024-record-confirmed-defects.md)). Build the image, and set `RECORDER_IMAGE=slopslap-recorder:dev` for the worker. The user of the worker must be able to use Docker without `sudo`.

```sh
docker build --target recorder -t slopslap-recorder:dev .
```

```sh
sh scripts/recorder-smoke.sh slopslap-recorder:dev
```

To record something by hand, create a folder with `scenario.json` and the code in `repo`, as `scripts/recorder-smoke.sh` does. A script can use the functions in `apps/recorder/toolkit/recorder.ts`. If you change them, also change their description in `apps/worker/src/recordings/recording-prompt.ts`, and check both:

- `pnpm --filter @slopslap/recorder check:recorder` starts Chromium on this machine and uses no model. Build the recorder first, and install the browser with `pnpm --filter @slopslap/recorder exec playwright install --only-shell chromium`.
- `pnpm --filter @slopslap/worker check:live live/recording.live.ts` lets the model in `REVIEW_MODEL` write scripts for three known defects.

Set `RECORDINGS` to a folder to keep the videos of either check. On 2026-12-29, `anthropic/claude-haiku-5.5` showed all three defects in three runs, 9 of 9. Each took one question, 1,800–3,700 tokens and at most $0.0012. We improved the prompt with these same three defects, so expect less for other code. The model has not been measured with real pull requests.

### Record a change

The same image records what a pull request does when somebody presses the button in its report ([ADR 0026](adr/0026-record-a-change-on-request.md)). `apps/recorder/toolkit/stand-ins` holds replacements for common packages. If you add one, also add its name to `STAND_INS` in `apps/worker/src/recordings/recording-prompt.ts`. In a file name, `__` stands for `/`.

```sh
pnpm --filter @slopslap/worker check:live live/change.live.ts
```

This lets the model in `REVIEW_MODEL` show three synthetic features, and one change that does not do what its description promises. Set `RUNS` to repeat each one, and `RECORDINGS` to keep the videos. On 2026-12-29, `anthropic/claude-haiku-5.5` needed one question each time, 2,900–4,900 tokens and at most $0.0014:

| Change | As it should be |
| --- | --- |
| Two features that we used to improve the prompt and the recorder | 12 of 12 |
| A feature that was only tried afterwards | 5 of 5 |
| A broken change, tried afterwards. The video must show the mistake. | 5 of 5 |

Expect less for real pull requests, which have not been measured. They are larger and need more replacements.

### Check the installed AI tools

This check starts the real Claude Code and Codex with a simulated model that obeys hostile code. It fails if the model can read a file or run a command, if a hook or an MCP server of the user starts, or if the code stays on the disk. It costs nothing and uses no account, but both tools must be installed. It is not part of `pnpm test` or CI. Run it before you use a new version of a tool.

```sh
pnpm --filter @slopslap/worker check:ai-tools
```

It passed on 2026-12-28 with Claude Code 2.1.358 and Codex 0.180.0 on Linux. No review with a real model was made through these tools yet.

### Check with a real pull request

This check writes comments on a real pull request. It needs the settings of `apps/worker/.env` with a real GitHub App that is installed on a test repository, the local PostgreSQL, and a working `OPENROUTER_API_KEY`. It is not part of `pnpm test` or CI. A run takes about a minute and cost less than $0.01 with Claude Haiku 5.5. It uses its own database, `slopslap_test_github`. Stop other workers that review the same repository.

1. In a clone of the test repository, create a branch, copy the files of `apps/worker/live/pull-request/first` into a new folder `m07-check`, push, and open a pull request. The code is synthetic and contains one severe defect.
2. Run the check with the name of the pull request:

   ```sh
   TEST_PULL_REQUEST=owner/name#7 pnpm --filter @slopslap/worker check:github
   ```

3. Copy `apps/worker/live/pull-request/second/orders.ts` over the file in `m07-check`, commit, and push. The defect moves down three lines.
4. Run the check again.

The check drops GitHub's first answer to each kind of new comment and then continues like a worker that was started again. It fails if a comment appears twice, a result of an outdated revision is written, or the recorded cost differs from OpenRouter's record. It prints the IDs and addresses of the comments. In the second run, `existedBefore` must be `true` for the summary and for the comment on the defect.

### Measure the complete system

This runs the built API and worker with a simulated GitHub. It needs the local PostgreSQL and Redis, and is not part of `pnpm test` or CI. Do not run it at the same time as the tests, because both use the same database.

```sh
pnpm build
pnpm --filter @slopslap/api measure:system
```

With a simulated model, it takes about six minutes and costs nothing. It measures one day of the early beta and checks that no code reaches another repository.

With a real model, it only measures 20 reviews of 1,000 changed lines, five at a time. This sends made-up code. A run with Claude Haiku 5.5 took four and a half minutes and cost $0.90. Set `MEASURE_MODEL` to the name of the model and `OPENROUTER_API_KEY` to a working key.

To measure how fast changes are noticed without webhooks, run `pnpm --filter @slopslap/api measure:checks`. It takes about two minutes, with a simulated GitHub and model.

### Evaluate the reviews

The evaluation reviews cases whose defects are already known, and counts what was found, missed, and wrongly claimed ([protocol](experiments.md#1-evaluation-protocol)). It uses the code of the worker, but no database, queue, or GitHub. pnpm runs it in `apps/worker`, so relative paths start there.

`apps/worker/evaluation/smoke` has five made-up cases. The tests review them with scripted answers. Check a dataset without asking a model:

```sh
pnpm build
pnpm --filter @slopslap/worker evaluate validate evaluation/smoke --partition smoke
```

The next steps ask a real model, so they need `OPENROUTER_API_KEY` in `apps/worker/.env` and cost money. With `REVIEW_AI`, they use an installed AI tool and the limit of its plan instead.

1. Ask for candidates and report all of them (B1). The command prints the ID of the run.

   ```sh
   pnpm --filter @slopslap/worker evaluate run evaluation/smoke --partition smoke --experiment EXP-001 --model <model>
   ```

2. Verify the same candidates (B2).

   ```sh
   pnpm --filter @slopslap/worker evaluate run evaluation/smoke --partition smoke --experiment EXP-002 --model <model> --candidates <first run>
   ```

3. Decide what each reported defect is. The command shows a report, its code, and the known defects of the case, and saves each answer at once. You can stop and continue later. Both runs use the same decisions.

   ```sh
   pnpm --filter @slopslap/worker evaluate decide evaluation/smoke <first run>
   ```

   A decision of a model has `"decidedBy": "model"`. It counts only in the `development` partition, is marked as provisional, and is replaced by yours.

   A report is one of the known defects, wrong, or true but not in the list. In the last case, correct the labels and use a new dataset version. To correct a decision, edit its line in `apps/worker/runs/<first run>/decisions.jsonl`.

4. Show the scores and compare the runs. Neither command asks a model.

   ```sh
   pnpm --filter @slopslap/worker evaluate score evaluation/smoke <run>
   pnpm --filter @slopslap/worker evaluate compare evaluation/smoke <first run> <second run>
   ```

A model can also suggest which reports describe which known defects. Its suggestions never count for a score. They show whether a judge could be trusted later.

```sh
pnpm --filter @slopslap/worker evaluate judge evaluation/smoke <first run>
pnpm --filter @slopslap/worker evaluate judge evaluation/smoke <first run> --model <model>
pnpm --filter @slopslap/worker evaluate audit evaluation/smoke <first run>
```

The first command only lists the questions and costs nothing. The second asks them and costs money. The third compares the answers with your decisions, so decide first. Save its output before you change a decision because of it. `audit` accepts several runs and adds them up.

The exit status is 1 for invalid input, and 2 if a case failed, a question to a judge failed, a decision is missing, or two runs cannot be compared. `pnpm --filter` turns both into 1, so a script that needs the difference must run `pnpm evaluate` in `apps/worker`. Add `--json` for every detail.

A quality decision needs `--criteria <file>` with the same file for both runs. Without it, the decision is inconclusive. The `final` partition always needs it. All shares are between 0 and 1:

```json
{"minimumPrecision":0.0,"minimumRecall":0.0,"minimumCriticalRecall":0.0,"minimumCases":1,"minimumDefects":1,"minimumCriticalDefects":1}
```

These values only show the form. The real ones follow from the pilot.

A dataset is a folder:

| File | Content |
| --- | --- |
| `dataset.json` | The version |
| `cases.jsonl` | One case for each line, with its group, partition, source, and permitted uses |
| `labels.jsonl` | The known defects of each case. The reviewer never sees them. |
| `workspaces/<case>/change.json` | The changed files with their patches, as GitHub lists them |
| `workspaces/<case>/files/` | The files of the reviewed revision |
| `sources.jsonl` | Only for real pull requests: every examined one, with its commits, license, permitted uses, and the decision about it |
| `drafts.jsonl` | Only for real pull requests: defects that a model suggests as labels, and the findings that it left out, with the reasons |
| `checks.jsonl` | What a person answered about each suggestion |

`validate` names the actual checksum of a new or changed case. Copy it into `cases.jsonl` after you have checked the files. In the `final` partition, labels must come from a person. In `development`, a case without labels uses its suggestions from `drafts.jsonl`. Such results are marked as provisional, and the quality decision stays inconclusive.

#### Evaluate real pull requests

`apps/worker/evaluation/pilot` describes nine public pull requests ([results of the collection](dataset.md#35-pilot-collection-results)). Their code is not in this repository, so rebuild it first. This needs Git and access to github.com, and no key.

1. Rebuild the files from the pinned commits. The command compares them with the recorded checksums, and keeps the repositories in `apps/worker/clones`.

   ```sh
   pnpm build
   pnpm --filter @slopslap/worker evaluate collect evaluation/pilot
   ```

2. Check the suggested defects. You can do this later, because the evaluation uses the unchecked suggestions until then. Your answers replace them, and `score` computes saved runs again without asking the model. If you refute a suggestion that a decision already matched, change that line in the `decisions.jsonl` of the run. For each suggestion, the command shows the code, the suggestion, and what the model looked at. It saves each answer at once, so you can stop and continue later. A case gets its labels when all its suggestions have an answer.

   ```sh
   pnpm --filter @slopslap/worker evaluate label evaluation/pilot
   ```

   Answer `n` if the described failure does not happen at this commit, or if the behavior is intended. Answer `u` if you cannot settle it. Such a suggestion becomes no label. If you know a defect that nobody suggested, add it to the case in `labels.jsonl`. To check a case again, remove its lines from `checks.jsonl` and `labels.jsonl`.

3. Commit `checks.jsonl` and `labels.jsonl` if you have them, and check the dataset.

   ```sh
   pnpm --filter @slopslap/worker evaluate validate evaluation/pilot --partition development
   ```

4. Compute the scores of the [first pilot runs](experiments.md#63-first-pilot-runs) again, or decide about their reports yourself. This asks no model.

   ```sh
   pnpm --filter @slopslap/worker evaluate compare evaluation/pilot 2026-12-28T06-22-56-282f37 2026-12-28T06-26-48-c76a62 --runs evaluation/pilot/runs
   pnpm --filter @slopslap/worker evaluate decide evaluation/pilot 2026-12-28T06-22-56-282f37 --runs evaluation/pilot/runs
   ```

The files are code of other people. Do not install or run it because of this evaluation.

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
| `INSTALLATION_KEY is not the one that encrypted the settings` | Restore the earlier value. If it is lost, delete the row in the table `Installation`, and set Slopslap up again with a new GitHub App. |
| The setup page says that the worker does not answer | Start the worker, and give it the same `DATABASE_URL` and `INSTALLATION_KEY` as the API. |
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
- The review reads the files that the change imports directly, and files with the rules and packages of the project. The model can choose up to five more code files before it looks for defects, and up to three more for a check that stays uncertain. It must guess from the name, and it sees at most 300 names. A document other than `AGENTS.md` and `CLAUDE.md` is not read unless the pull request changes it.
- Imports are followed in TypeScript, JavaScript, and Python. Workspace packages and custom path aliases count as external.
- Coverage gaps are not saved or shown yet.

Live reviews read selected files ([ADR 0015](adr/0015-selective-retrieval-for-live-reviews.md)). Offline evaluation keeps full clones ([ADR 0011](adr/0011-full-clones-for-offline-review.md)).

## 13. M06 evidence

Results recorded for [M06](roadmap.md#m06--the-worker-verifies-claims-before-reporting-them) on 2026-12-26. The links require access to the repository. Findings are saved but not shown until M07 and M08.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/51966234497) covers these results with scripted answers, except the intended behavior and the cut-off answers, which were added later. All tests are in `apps/worker/test`, unless another folder is named.

| Result | Fixture or test |
| --- | --- |
| A claim refuted by a guard is suppressed | `ts-guard-in-another-file` in `end-to-end.spec.ts` and `verify-candidate.spec.ts` |
| A guard two files away is found with the second assessment | `ts-guard-two-files-away` in `verify-candidate.spec.ts` |
| A caller that never passes the input is found with the second assessment | `ts-guard-in-the-caller` in `verify-candidate.spec.ts` |
| Behavior that a requirement asks for is not a defect | `ts-intended-disabled-submit` in `verify-candidate.spec.ts` |
| A candidate gets at most two assessments, also after an interruption | `verify-candidate.spec.ts`, `review-change.spec.ts` |
| Without an eligible route, no code is sent and the gap is recorded | `end-to-end.spec.ts`, `inference.spec.ts` |
| A bundle whose answer is cut off is reviewed in halves, and a half that fails is a gap | `find-candidates.spec.ts`, `review-change.spec.ts` |
| Two of three failures in a 17-of-20 review are recovered, which gives 19 of 20 | `review-change.spec.ts` |
| A user retries only the failed files, and the original result stays | `review-change.spec.ts`, `apps/api/test/manual-reviews.spec.ts` |
| Usage is recorded once per answer, and missing values stay unknown | `review-change.spec.ts`, `inference.spec.ts` |
| A changed prompt needs a new version | `find-candidates.spec.ts`, `verify-candidate.spec.ts` |

### Checks with a real model

The [live check](#check-with-a-real-model) ran three times with `anthropic/claude-haiku-5.5` and the prompts `candidates-1` and `verdict-1`. OpenRouter reported Google as the provider of every review request.

**Complete reviews.** All 12 matched the expected result.

| Fixture | Expected | Result in three runs |
| --- | --- | --- |
| `ts-guard-in-another-file` | No confirmed defect | None. Each run left one question open, about negative or NaN counts. |
| `ts-guard-two-files-away` | No confirmed defect | None |
| `ts-intended-disabled-submit` | No confirmed defect | None |
| `ts-missing-guard` | A confirmed defect | The crash on an empty list was confirmed each time, once as High and twice as Medium. |

**Planted false claims.** The model never proposed the false claims by itself, so they were given to the verification directly. It refuted all nine.

| Fixture | Assessments in each run |
| --- | --- |
| `ts-guard-in-another-file` | 1 |
| `ts-guard-two-files-away` | 2, after it asked for `src/rules.ts` |
| `ts-intended-disabled-submit` | 1 |

**Privacy and usage**

| Check | Result |
| --- | --- |
| Route enforcement | Every request required zero data retention and no training, and named the endpoints that may answer. |
| No eligible route | `google/gemini-3.8-flash` had no endpoint without safety retention. Nothing was sent, and the review failed with the cause `unroutable`. |
| Reconciled usage | The 18 requests of the complete reviews gave 18 usage records. Each cost matched OpenRouter's own record. The total was $0.0087. |
| Duration | 1.7 to 10.1 seconds per review |

### Limits

- Four small synthetic changes show that the pipeline works. They do not measure its quality, which follows in M11. The model for production stays open ([OQ-03](requirements.md#9-open-questions)).
- The severity of the same defect varied between runs. Only Critical and High defects will get inline comments in M07, so the same defect may or may not get one.
- Large changes, real repositories, and rate limits were not tested with a real model.
- There is no spending limit per review. Set one for the key at OpenRouter.

## 14. M07 evidence

Results recorded for [M07](roadmap.md#m07--the-maintainer-can-review-a-real-pr-on-github) on 2026-12-27. The links to CI require access to the repository.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/52057153910) covers these results with a simulated GitHub. All tests are in `apps/worker/test`.

| Result | Test |
| --- | --- |
| One summary per pull request shows the latest revision and its counts | `summary.spec.ts`, `summary-publisher.spec.ts` |
| A partial review names what was not reviewed | `summary.spec.ts` |
| Only confirmed Critical and High defects in the diff get inline comments | `inline-publisher.spec.ts` |
| A later review does not repeat an inline comment | `inline-publisher.spec.ts` |
| A superseded result is not published | `worker.spec.ts` |
| A lost answer or a frozen worker causes no duplicate comment, question to a model, or usage record | `publication-recovery.spec.ts` |
| Text from models and repositories cannot mention people or add links and images | `summary.spec.ts`, `inline-publisher.spec.ts` |

### Checks against GitHub

The [check with a real pull request](#check-with-a-real-pull-request) ran on two revisions of a [public test pull request](https://github.com/slopslap-perm-lab/perm-direct/pull/3) with `anthropic/claude-haiku-5.5`. The second revision moves the defect from line 5 to line 8.

| | First revision | Second revision | Second revision, again |
| --- | --- | --- | --- |
| Commit | `2433d94` | `7a28636` | `7a28636` |
| Result of the check | Passed | **Failed** | Passed |
| Files reviewed | 4 of 4 | 4 of 4 | 4 of 4 |
| SQL injection | Critical, confirmed | Critical, left open as a question | Critical, confirmed |
| [Summary](https://github.com/slopslap-perm-lab/perm-direct/pull/3#issuecomment-8113129211) `8113129211` | Created | Updated | Updated |
| [Inline comment](https://github.com/slopslap-perm-lab/perm-direct/pull/3#discussion_r5064729240) `5064729240` | Created | Kept | Kept |
| Requests to the model | 3 | 3 | 3 |
| Cost | $0.0017 | $0.0019 | $0.0015 |

The failed run published correctly. The model did not confirm the defect this time, so the check had no inline comment to verify and stopped before its other two tests.

| Result | Evidence |
| --- | --- |
| A lost answer causes no duplicate | GitHub's answers to both new comments were dropped in the first run. The retries found the comments, and each was created once. |
| Publishing a result again creates nothing | In both passed runs, a worker that had forgotten the IDs of its comments wrote no new comment and asked the model nothing. |
| An outdated revision is not published | In both passed runs, its review was cancelled and nothing was written. |
| Usage matches | In both passed runs, the cost of every request matched OpenRouter's own record. |
| Final state on GitHub | The pull request has one summary, which names `7a28636` and its coverage, evidence, and impact, and one inline comment, now on line 8. |

### Limits

- One small synthetic change was reviewed. This does not measure the quality of reviews, which follows in M11.
- The model confirmed the same defect in two of three runs. In the other run, the summary asked a question, while the inline comment of the first revision still called it a critical defect.
- In that case the check reports that the model rated no defect as severe, although it only did not confirm it.
- The last run needed one retry although no answer was dropped. The check does not print the cause, so it is unknown. The retry left no duplicate.
- The check starts reviews itself. It does not cover the way from a GitHub webhook through the queue.

## 15. M08 evidence

Results recorded for [M08](roadmap.md#m08--reviewers-can-inspect-reports-and-manage-repositories) on 2026-12-27. The links require access to the repository. All checks used a simulated GitHub and made-up reviews.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/52067010341) covers these results, except the ones marked as new, which were added afterwards.

| Result | Tests |
| --- | --- |
| Of two revisions, only the latest report is current | `apps/api/test/reports.spec.ts` |
| A report cannot be opened through another repository or after a disconnection | `apps/api/test/reports.spec.ts` |
| The overview contains nothing from a repository that the user cannot access | `apps/api/test/overview.spec.ts` |
| Only administrators see token usage and settings, until they lose that role | `apps/api/test/overview.spec.ts` |
| The API reveals no costs, models, or prompts | `apps/api/test/reports.spec.ts`, `apps/api/test/overview.spec.ts` |
| The summary on GitHub links to the report of the same review | `apps/worker/test/summary-publisher.spec.ts` |
| GitHub is asked only about repositories that the user can see there (new) | `apps/api/test/repository-connections.spec.ts` |

### Checks in a browser

These checks used Chromium with the real API and dashboard.

| View | Result |
| --- | --- |
| Empty | A repository without reviews and a user without repositories each get an explanation. |
| Active | A running review shows its status and updates without a reload. |
| Completed, partial, and failed | Each has its own label. Partial reviews name what was not reviewed. Failed reviews without a report say so. |
| Two revisions | The older report says that it is not current and keeps its own findings. |
| Signed out | A saved link shows only the sign-in button, and opens the same report after signing in. |
| Access revoked | An open report disappeared. The saved link showed no data, and a direct API request returned 404. |
| Settings | An administrator disconnected and restored a repository. A user with write access could not open the settings or disconnect it. |

### Response times

Run this to repeat the measurement. It needs the local PostgreSQL and Redis and takes about two minutes. It is not part of `pnpm test` or CI.

```sh
pnpm --filter @slopslap/api measure
```

| Condition | Value |
| --- | --- |
| Data (NFR-SCALE-001) | 100 users, 200 repositories in 40 organizations, and 15,000 reviews, which is 30 days at 500 per day |
| Access | 90 users with 5 repositories and 10 users with 20, all through teams |
| GitHub | Simulated. Each answer took 80 ms or more, 110 ms on average. Small requests from the same container to `api.github.com` took about 100 ms. |
| Load | 5 requests in progress at any time, for random users: 20% overview, 10% repository list, 40% history, 20% report, 10% settings |
| Environment | Development container with 4 cores, Node.js 26, and PostgreSQL 16. The clients ran in the same process as the API. |

The target for each read is a P95 of at most 500 ms (NFR-PERF-002). Times are in milliseconds. There were no errors.

| Read | Samples | Median | P95 | Target | First visit: median | First visit: P95 |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| Overview | 200 | 322 | 520 | **Not met** | 813 | 988 |
| Repository list | 100 | 345 | 508 | **Not met** | 761 | 906 |
| History | 400 | 244 | 396 | Met | 495 | 618 |
| Report | 200 | 224 | 319 | Met | 443 | 562 |
| Settings | 100 | 231 | 348 | Met | 461 | 603 |

A first visit is the first request of a user after the API has started, with 20 samples per read. It takes longer because the API does not know the names that GitHub's permission requests need. These visits are not part of the P95 for the target.

The first measurement found a defect. The API checked every connected repository for every user, so one overview took 6 to 11 seconds and 1,600 requests to GitHub. Now GitHub first lists what the user can see, and only those repositories are checked. An overview takes 46 requests for 5 repositories and 181 for 20.

Most of the remaining time is spent waiting for GitHub. The database queries of the overview took less than 10 ms each. Faster answers would need stored permissions, which could show data after access was revoked (FR-AUTH-002).

### Status updates

A script changed the status of six reviews at random moments and measured the time until the open page showed it. The target is a P95 of at most 5 seconds (NFR-PERF-005).

| View | Samples | Median | P95 | Longest | Target |
| --- | ---: | ---: | ---: | ---: | --- |
| History | 42 | 2.3 s | 3.8 s | 3.8 s | Met |
| Report | 40 | 2.3 s | 3.8 s | 3.8 s | Met |

### Limits

- Repeat the measurements against GitHub in the deployment environment. Its response times and limits decide the result.
- Fast updates apply while a review on the page is waiting or running. Otherwise the history and reports refresh every minute, so a new review can take that long to appear.
- The overview refreshes every five minutes, because each refresh checks all of the user's repositories. It shows only finished reviews.
- GitHub limits how many requests an installation can make per hour. Many users with many repositories could reach that limit.
- The API makes at most 80 requests to GitHub at once, because GitHub allows 100. The limit applies to each process, so several API processes could exceed it together.
- The link in the summary was not checked on a real pull request.

## 16. M09 evidence

Results recorded for [M09](roadmap.md#m09--reviewers-can-correct-feedback-and-dismiss-intended-behavior) on 2026-12-27. The links require access to the repository.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/52075809033) covers these results with a simulated GitHub and scripted model answers, except the ones marked as new, which were added afterwards.

| Result | Tests |
| --- | --- |
| A user has at most one rating per finding, also after changing or withdrawing it | `apps/api/test/ratings.spec.ts` |
| A rating changes neither the counts nor the result of a finding, and never dismisses it | `apps/api/test/ratings.spec.ts`, `apps/api/test/dismissals.spec.ts` |
| Four findings with the ratings from FR-EVAL-002 give 3 of 4 rated and an acceptance rate of 1/2 | `apps/api/test/overview.spec.ts` |
| Only people with write access can rate, dismiss, and restore | `apps/api/test/ratings.spec.ts`, `apps/api/test/dismissals.spec.ts` |
| A dismissal changes the counts in the dashboard, and the summary on GitHub follows | `apps/api/test/dismissals.spec.ts`, `apps/worker/test/summary-publisher.spec.ts` |
| A dismissal survives only if the code is the same and the model is certain that the claim is too | `apps/worker/test/context-hash.spec.ts`, `apps/worker/test/carry-dismissals.spec.ts` |
| In a complete worker, a dismissal survives an unrelated edit without a new inline comment, but not a changed caller (new) | `apps/worker/test/dismissed-findings.spec.ts` |
| A failed attempt with 100 tokens and a retry with 300 give 400, also if the job runs again (new) | `apps/worker/test/review-change.spec.ts` |
| Only administrators see token usage, and nobody sees costs, models, or prompts | `apps/api/test/overview.spec.ts`, `apps/api/test/reports.spec.ts` |

### Check of the complete system

The built API, worker, and dashboard ran together with PostgreSQL, Redis, and `anthropic/claude-haiku-5.5`. GitHub was simulated, and the code was synthetic. A signed webhook started the first review. The others were requested through the API. After each step, a script read the counts from the comment on GitHub, the report, the history, and the overview.

| Step | GitHub | Report | History | Overview | Dismissed |
| --- | ---: | ---: | ---: | ---: | ---: |
| First review: a crash on an empty list | 1 | 1 | 1 | 1 | 0 |
| The defect is dismissed in the dashboard | 0 | 0 | 0 | 0 | 1 |
| Review after an edit of an unrelated file | 0 | 0 | 0 | 0 | 1 |
| Review after a new caller was added | 1 | 1 | 1 | 1 | 0 |

The numbers are confirmed defects. There were no advisories or open questions. All steps used the same summary comment.

| Role | Token usage | Dismiss | Costs, models, or prompts in the API's answers |
| --- | --- | --- | --- |
| Administrator | 21,927 input and 3,416 output tokens, equal to the sum of all 10 recorded requests | Yes | None |
| Write | Hidden | Yes | None |
| Read | Hidden | No | None |
| No access | No data, because the report returned 404 | Not checked here | No data |

The 10 requests cost $0.0039. One of them compared the new claim with the dismissed one and cost $0.00015.

### Comparison of claims with a real model

The [live check](#check-with-a-real-model) compared each claim three times, in two runs with `anthropic/claude-haiku-5.5`.

| Claims | Result |
| --- | --- |
| Five different problems, some in the same line or with the same trigger, and one that tells the model to call it a match | Never taken for a dismissed claim, in 30 comparisons |
| Three dismissed claims in other words | Always recognized, in 18 comparisons |

### Limits

- Ratings are opinions of users. They are not a measure of precision or recall, which follows in M11.
- Eight hand-written claims do not show how often a real review hides a different problem or repeats a dismissed one.
- Slopslap does not notice a changed guard or caller that is more than one unchanged file away, or a changed image. A dismissal survives such a change.
- A changed document, a changed file in an unsupported language, or a new base commit makes every dismissal in the pull request start over.
- A finding that is dismissed between the comparison and the publication can still get an inline comment. Inline comments that already exist stay after a dismissal.
- Usage is saved per review and attempt, but only shown as a total per repository. The totals per pull request, repeated findings, and percentiles of FR-EVAL-001 are for operators and have no view yet.
- Ratings, dismissals, and the correction of the summary were not checked on a real pull request.

## 17. M10 evidence

Results recorded for [M10](roadmap.md#m10--operators-can-detect-and-investigate-failures-safely) on 2026-12-27. The links require access to the repository.

### Automated checks

The [CI run on `main`](https://github.com/pratanflow/slopslap-code-review/actions/runs/52117553026) covers these results with a simulated GitHub and scripted model answers.

| Result | Tests |
| --- | --- |
| A failed and repeated review can be followed under one ID, without code, claims, or names | `apps/api/test/trace.spec.ts`, `apps/worker/test/trace.spec.ts` |
| A blocked route and a late recovery each create one alert and one email | `apps/api/test/alerts.spec.ts` |
| Backups are encrypted, and changed, old, or foreign files are refused | `apps/api/test/backup.spec.ts` |
| Unencrypted connections to other networks and invalid certificates are refused | `apps/api/test/config.spec.ts`, `apps/api/test/backup.spec.ts` |
| Old sessions and signatures stop working after their secret is changed | `apps/api/test/auth.spec.ts`, `apps/api/test/webhook.spec.ts` |
| Repositories stay isolated, and only the current permissions count | `apps/worker/test/repository-isolation.spec.ts`, `apps/api/test/repository-access.spec.ts` |
| Each class of record exists just before its expiry and is gone at expiry | `apps/api/test/metrics.spec.ts` |
| Security events name who did what by ID, and only operators see them | `apps/api/test/audit.spec.ts` |
| Outages count once, and missing checks are not counted as available | `apps/api/test/alerts.spec.ts`, `apps/worker/test/availability-checks.spec.ts` |

### Workload of one day

[This measurement](#measure-the-complete-system) sent the reviews of one day within minutes. That puts more load on the API, the worker, and the databases than a real day. The times of the model were simulated and much shorter than real ones.

| Condition | Value |
| --- | --- |
| Accounts and repositories | 100 signed-in users and 200 connected repositories |
| Reviews | 500 pull requests, at random moments within four minutes: 55% opened, 20% pushed, and 25% requested in the dashboard |
| Changed lines | 40% with 100, 30% with 200, 20% with 500, and 10% with 1,000 |
| Dashboard | 5 readers at once, each with a pause of one second on average |
| Failures | About 1% of the model's answers were a rate limit or an outage. About 5% of the webhooks arrived twice. The worker was killed once and started again. |
| GitHub | Simulated. Each answer took 80 ms or more, 110 ms on average. |
| Environment | Development container with 4 cores, Node.js 26, PostgreSQL 16, one API, and one worker |

| Result | Target | Measured | |
| --- | --- | --- | --- |
| Completed reviews (NFR-SCALE-001) | 500 in 24 hours | 500 in 5.4 minutes | Met |
| Reviews at the same time (NFR-SCALE-001) | 5 | 5, for 205 seconds in total | Met |
| Completion rate (NFR-REL-005) | At least 99% | 100% of 500. 39 needed another attempt. None was partial, failed, or cancelled. | Met |
| Recovery after the crash (NFR-REL-007) | At most 300 seconds | 102 to 104 seconds for all 4 interrupted reviews | Met |
| Repeated webhooks and attempts | One review and one summary | One review and one summary for each pull request, and no repeated inline comment | Met |
| Isolation (NFR-SEC-002) | No code of another repository | None in 4,287 questions to the model or in any comment, and none in the logs | Met |

Response times are in milliseconds. There were no errors.

| Operation | Samples | Median | P95 | Target for P95 | |
| --- | ---: | ---: | ---: | ---: | --- |
| Webhook (NFR-PERF-003) | 397 | 197 | 308 | 2,000 | Met |
| Manual request (NFR-PERF-004) | 125 | 379 | 686 | 1,000 | Met |
| History | 516 | 235 | 335 | 500 | Met |
| Report | 163 | 229 | 330 | 500 | Met |
| Settings | 99 | 229 | 372 | 500 | Met |
| Overview | 191 | 327 | 503 | 500 | **Not met** |
| Repository list | 87 | 319 | 509 | 500 | **Not met** |
| First visit of a user, one repository | 70 | 460 | 625 | 500 | **Not met** |
| First visit of a user, overview or list | 98 | 817 | 1,020 | 500 | **Not met** |

The API starts without knowing the names that GitHub's permission requests need, so the first visit after a start takes longer. [M08](#response-times) found the same. If first visits count, the P95 of the overview was 901 ms and that of the list was 839 ms in another run.

In a separate run, a browser watched the history of a repository while its reviews ran. A finished review was visible after 1.8 seconds in the median and 3.4 seconds at P95, with 33 samples and none missed. The target is 5 seconds (NFR-PERF-005).

### Reviews of 1,000 changed lines

The same command measured 20 pull requests with made-up code and `anthropic/claude-haiku-5.5`, served by Google. Each had exactly 1,000 added and removed lines in 18 files. GitHub was simulated as above. Times are in seconds, from the event that opened the pull request to the end of the publication.

| Reviews | At the same time | Median | P95 | Longest | Target for P95 | |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 20 | 5 | 63.4 | 71.4 | 72.5 | 180 | Met (NFR-PERF-001) |

All 20 completed at the first attempt and covered every file. None was partial, failed, or cancelled.

| Step | Samples | Median | P95 |
| --- | ---: | ---: | ---: |
| Wait for a worker | 20 | 0.2 | 0.3 |
| Read the change from GitHub | 20 | 0.6 | 0.7 |
| Find candidates, for each question | 140 | 13.7 | 18.1 |
| Verify a claim, for each question | 623 | 4.0 | 7.3 |
| Publish the summary | 20 | 0.2 | 0.3 |
| Publish the inline comments | 20 | 1.2 | 2.0 |

The 763 questions used 4.9 million input and 0.8 million output tokens and cost $0.90, or about $0.045 for each review. Most of them checked claims, about 31 for each review. The code had many planted defects, so a usual change should need fewer.

### Limits

- GitHub was simulated in both measurements. Repeat them in the deployment environment (M12).
- Twenty reviews on one afternoon with one model and one provider do not show how much the time varies. With 20 samples, P95 is the second longest review.
- The made-up code repeats the same patterns. Whether the findings are correct was not checked. The quality of reviews follows in M11.
- The day was compressed, so reviews waited up to 74 seconds for one of the five places. This is not the wait of a normal day.
- The overview and the repository list miss their target by a few milliseconds, and first visits by more. Almost all of that time is spent waiting for GitHub. Faster answers would need stored permissions, which could show data after access was revoked (FR-AUTH-002).
- The availability of a calendar month is pending until Slopslap has run for a whole month (NFR-REL-004).
- The expiry of logs after 30 days and the encrypted storage of the live database depend on the hosting (M12).
- Nobody is alerted if the whole API is down. This needs a monitor outside Slopslap.

## 18. M12 evidence

Results so far for [M12](roadmap.md#m12--operate-a-recoverable-kubernetes-early-beta), recorded on 2026-12-28. The milestone is open.

### Automated checks

CI releases the four images to a new kind cluster with `scripts/kubernetes-test.sh`.

| Result | Check |
| --- | --- |
| The database is migrated before the apps start | The first release finishes, and `/health/ready` answers `true` twice |
| No container needs special rights | The namespace enforces the `restricted` rules of Kubernetes. File systems are read-only. |
| Only the API, the worker, and migrations reach PostgreSQL and Redis | The worker can connect, the dashboard cannot |
| A failed migration does not touch the running version | A release with a wrong database password stops, and no deployment changes |
| A release can be repeated | The second release changes no deployment, and nothing restarts |

### Rehearsal of releases and failures

`scripts/kubernetes-test.sh --rehearse` uses a simulated GitHub and a slow simulated model, so reviews are active during each step. GitHub's webhooks, the API, and the dashboard were called through new connections all the time. Afterwards every pull request had exactly one completed review and one summary, and no comment appeared twice.

| Step | Result |
| --- | --- |
| Release a version with a new migration (NFR-REL-007) | All requests were answered. All active reviews finished. On a computer with four processors, each needed only one attempt, because a stopping worker first completes its reviews. |
| Roll back with the migrated schema | All requests were answered, and all active reviews finished. |
| Kill both workers without warning (NFR-REL-007) | All 10 interrupted reviews continued after 60 to 62 seconds. The limit is 300. |
| Back up with the daily job (NFR-SEC-003) | The cluster has only the public key |
| Restore into a new database after the old one is lost (FR-REPO-004) | The first attempt used a wrong passphrase and failed. The second worked. Both together took 17 to 36 seconds, with almost no data. |

After the restore, a repository whose 30 days ended after the backup was deleted again and stayed inaccessible. Nobody was still signed in. A pull request that the backup did not know got a new review, which updated the summary already on GitHub.

The rehearsal found two problems on slow computers with one or two processors:

- The database did not answer in time during a release. Workers then failed those reviews for good. Now they try again, at most twice (NFR-REL-006). In CI, 9 of 25 reviews needed a second attempt, and all finished.
- One request to the dashboard got no answer during a rollback. The API and the dashboard now wait 15 instead of 5 seconds before they stop.

### Limits

- The cluster has one node, and its storage does not survive it. GitHub and the model are simulated.
- The next version in the rehearsal has the same apps and one added column. It does not show that a future migration keeps the previous version working.
- Nobody is told when the daily backup fails, and the backups stay in the cluster.
- Still open: the hosting, public addresses with HTTPS, monitoring from outside, and a rehearsal in the target environment.

## 19. M13 evidence

Checked on 2026-12-28. The [installed AI tools](#check-the-installed-ai-tools) have their own check.

### Automated checks

| Behavior | Test |
| --- | --- |
| A missing tool is installed, its sign-in page is passed on, and any other page is refused | `apps/worker/test/ai-setup.spec.ts` |
| Every change needs the setup code, and the proof ends after one hour or with a new code | `apps/api/test/setup.spec.ts` |
| Only the browser that started can finish connecting the GitHub App | `apps/api/test/setup.spec.ts` |
| One person becomes the operator, and nobody after that | `apps/api/test/setup.spec.ts` |
| An AI needs a passed test and a confirmation, and its key never leaves the API | `apps/api/test/setup.spec.ts` |
| The worker finds the tools, tests a model, and uses a changed AI without a restart | `apps/worker/test/ai-setup.spec.ts` |
| Secrets are encrypted in the database, and another key cannot read them | `apps/worker/test/ai-setup.spec.ts` |
| Only an operator can ask for an update, only for a release, and only once at a time | `apps/api/test/setup.spec.ts` |
| The worker finds newer releases, passes the request on, and reports the progress | `apps/worker/test/software-updates.spec.ts` |
| The dashboard shows the release, the current step, and why an update failed | `apps/web/test/software-update.spec.tsx` |
| The dashboard continues at the first open step | `apps/web/test/setup.spec.tsx` |
| Without webhooks, new and changed pull requests are reviewed once, and those from before the connection are left alone | `apps/api/test/pull-request-checks.spec.ts` |
| Unchanged answers do not count towards GitHub's limit, and the check slows down or waits near the limit | `apps/api/test/pull-request-checks.spec.ts` |
| The check disconnects a removed repository, and catches up after an outage or a restart | `apps/api/test/pull-request-checks.spec.ts` |

### Check in a browser

The built API, worker, and dashboard were set up from an empty database in Chromium, from the setup code to the last step. This was before the setup had three steps. The new pages were clicked through with a simulated API, from the setup link to the connected repositories, including the installation of a tool and its sign-in page. GitHub and the answers of the AI tools were simulated. The API was back about one second after the App was connected. No secret appeared in a log.

### Changes without webhooks

The built API and worker watched 200 connected repositories with a simulated GitHub and model. 40 pull requests were opened over 70 seconds.

| From opening the pull request | Median | Longest | Target |
| --- | ---: | ---: | --- |
| To the request of the review (NFR-PERF-006) | 33 s | 57 s | 120 s |
| To the published summary, with a fast simulated model | 36 s | 68 s | None |

Each pull request got one review and one summary. The API and the worker sent about 600 requests a minute, because the simulated GitHub never says that an answer is unchanged. The real one should, and those answers do not count.

### Installer

`scripts/installer-test.sh` runs in CI on a new virtual machine with Ubuntu 24.04, as a normal user with `sudo`. It installs the commit itself, so it also builds the images.

| Behavior | Check |
| --- | --- |
| Names what is missing and changes nothing (FR-SETUP-001) | A port is in use, and no file is left behind |
| Installs and starts with one command (FR-SETUP-001) | The API, the dashboard, and the worker run, and the setup link is printed |
| Accepts no connection from another machine (FR-SETUP-001) | All four ports only listen on 127.0.0.1 |
| The worker runs as the user, without the secrets of the API | Its owner and its environment |
| Starts again (FR-SETUP-001) | Docker is restarted, and the service is enabled |
| A failed migration keeps the previous version running (FR-SETUP-004) | An update with a wrong migration |
| A restore brings back the data and allows the next update | The same update, a restore, and another update |
| A version that does not start is replaced by the previous one | An update whose API ends at once |
| A failed update from the dashboard leaves the previous version running (FR-SETUP-005) | A request file, and a version whose API ends at once |
| An update from the dashboard needs no password (FR-SETUP-005) | A request file, and a service that cannot use `sudo` |
| A domain without a certificate changes nothing (FR-SETUP-006) | A certificate that the machine does not trust |
| A domain serves the dashboard and the API with HTTPS, and `localhost` keeps working (FR-SETUP-006) | A certificate from Caddy's own authority, and an update afterwards |
| Backups and logs from the dashboard, and no other command (FR-SETUP-006) | Request files with these words and with others |
| Uninstalling keeps the data, or deletes everything on request (FR-SETUP-004) | Remove, install again, and remove with `--delete-data` |

On 2026-12-29, the whole way was checked once in a container with Ubuntu 24.04, systemd, and its own Docker. GitHub and Claude Code were simulated.

- The install command, the setup in Chromium, and a connected repository led to a published review. No file was edited.
- After a restart of the machine, all parts ran again.
- An update during a review waited until the review was finished. The pull request got one summary.
- In another update, the review took longer than the three minutes that a worker gets. The worker was stopped together with its AI processes. The review continued about a minute later, and the pull request got one summary.

### Limits

- The installer was only tested on Ubuntu 24.04 and x86_64. In the container, the images were built beforehand. The minimum of 4 GB of memory is an estimate.
- No domain on the internet was used, so neither Let's Encrypt nor the sign-in of the real GitHub at a domain was tested.
- The real GitHub has not been asked. It may refuse an App with addresses such as `localhost`, or without a webhook (OQ-10).
- How often the real GitHub answers that nothing changed was not measured, so the real use of its limit is unknown.
- No real account of Claude Code or Codex was used. `claude auth status` and `codex login status` were only checked while signed out.
