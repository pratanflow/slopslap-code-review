<div align="center">

# Slopslap

**AI code review for GitHub pull requests that verifies its own findings before it reports them.**

[![CI](https://github.com/pratanflow/slopslap-code-review/actions/workflows/ci.yml/badge.svg)](https://github.com/pratanflow/slopslap-code-review/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-8-FF4438?logo=redis&logoColor=white)

[Features](#features) · [Install](#install) · [Architecture](#architecture) · [Tech stack](#tech-stack) · [Engineering highlights](#engineering-highlights) · [Evaluation](#evaluation) · [Development](#development)

<img src="docs/images/hero.png" alt="Slopslap dashboard with the connected repositories and the results of their reviews" width="850">

</div>

## Overview

AI makes it cheap to write a large pull request, but not to check one. Many AI reviewers add to the problem: they post plausible warnings that someone then has to disprove.

Slopslap runs on your own Linux machine and reviews with the AI tool that you already use, such as Claude Code or Codex. It separates **finding** a problem from **proving** it. One model call proposes defects. A second one checks the claims against the code, gives each its own verdict, and can ask for more files. The report shows what was confirmed, what remains an open question, and which files were not reviewed. A person always decides whether to merge.

> **Status:** The MVP and the installer are built. The complete way from the install command to a published review was tested with a simulated GitHub and AI tool. A first installation with the real ones comes next. The review quality is [still being measured](#evaluation).

## Features

- **Self-hosted.** One command installs it, and the browser guides you through the setup. Slopslap stores everything on your machine and needs no public address. If you want one, enter a domain in the dashboard, and it gets HTTPS by itself. Only GitHub and the AI that you choose receive code.
- **Your own AI.** Review with an installed Claude Code or Codex, or with a model on OpenRouter.
- **Automatic reviews.** Slopslap notices new pull requests and pushes in about a minute, or at once with webhooks. Rapid pushes are combined into one review of the latest revision.
- **Evidence for every finding.** Each defect names its location, trigger, impact, and the lines that support it.
- **Defects on video.** If you switch it on, Slopslap runs the code of a confirmed defect in a sandbox and records what happens, such as a double click that pays twice.
- **A video of the change, when you ask.** Press a button in the report, and Slopslap records whether a new feature does what its author promises. It names what the video does not show.
- **Results on GitHub.** One summary per pull request is updated in place, with inline comments for severe defects.
- **Honest coverage.** Unreviewed files and unresolved claims are listed, not hidden.
- **Feedback that lasts.** Reviewers rate findings and dismiss intended behavior. Later reviews of the same pull request remember it until the relevant code changes.
- **Operations view.** Operators see completion rate, latency, model cost, failures, and a trace of each review, and get alerts by email.

### Review report

<img src="docs/images/report.png" alt="Review report with two confirmed defects, coverage of five out of six files, and the evidence for a high-severity finding" width="850">

<table>
  <tr>
    <th width="50%">Review history</th>
    <th width="50%">Operations</th>
  </tr>
  <tr>
    <td valign="top"><img src="docs/images/history.png" alt="Review history of a repository with completed, incomplete, failed, and running reviews"></td>
    <td valign="top"><img src="docs/images/operations.png" alt="Operations page with a chart of reviews per day, completion rate, review time, recovery time, and model cost"></td>
  </tr>
</table>

<sub>The screenshots show the real dashboard with synthetic data.</sub>

## Install

You need Ubuntu 24.04 with Docker, and an account for Claude Code or Codex, or a key for OpenRouter. With a subscription, first read about the [terms of the providers](docs/adr/0021-use-installed-ai-tools.md#terms-of-the-providers), which are not clear about automatic reviews.

```sh
curl -fsSL https://raw.githubusercontent.com/pratanflow/slopslap-code-review/main/deploy/linux/install.sh | sh
```

The command opens the setup in your browser, or prints a link if it cannot. The rest happens there, in three steps:

<img src="docs/images/setup.png" alt="Setup page with three steps. The second lets you choose Claude Code, Codex, or OpenRouter, and a model" width="700">

Afterwards, `slopslap update`, `backup`, `restore`, and `uninstall` take care of the installation. The [installation guide](docs/install.md) explains the requirements, access from another computer, and backups.

## Architecture

The API and the worker are separate processes of one modular codebase. PostgreSQL is the source of truth. Redis only carries job IDs, so losing the queue does not lose a review. The dashboard, API, PostgreSQL, and Redis run in Docker Compose. The worker runs as a systemd service of the user, because it starts their AI tool.

```mermaid
flowchart TB
    GH[GitHub] -->|Changes| API[NestJS API]
    UI[Next.js dashboard] --> API
    API -->|Review and outbox entry<br/>in one transaction| DB[(PostgreSQL)]
    DB -->|Due entries| D[Outbox dispatcher]
    D -->|Job IDs| Q[(Redis + BullMQ)]
    Q --> W[NestJS review worker]
    W -->|Checkpoints and results| DB
    W -->|Code with secrets removed| AI[LLM through OpenRouter<br/>or an installed AI tool]
    W -->|Summary and inline comments| GH
```

### Review pipeline

```mermaid
flowchart TB
    A[Diff of one revision] --> B[Group related files and add related code]
    B --> E[Propose defects]
    E --> F{Verify each claim}
    F -->|Confirmed| G[Report each problem once]
    F -->|Refuted| H[Drop]
    F -->|Uncertain| I[Read more files,<br/>check once more]
    I -->|Confirmed| G
    I -->|Refuted| H
    I -->|Still uncertain| J[Ask a human]
```

### Design background

The pipeline builds on published work. Alibaba's open-source [OpenCodeReview](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/agent.go#L283) informed the design. Both systems review related files as a group and use a second LLM step to filter the findings. Slopslap is a separate implementation in TypeScript, and its second step works differently:

| | OpenCodeReview (inspected version) | Slopslap |
| --- | --- | --- |
| **Verification** | A filter that can be skipped | A step for every finding |
| **What it judges** | Which comments of a file group to remove | Each claim gets its own verdict and evidence, with up to eight claims in one request |
| **Result** | Selects comments to remove | Confirmed, refuted, or uncertain |
| **Evidence** | The diff and the comments | The diff, related code, and more files on request |
| **Unclear cases** | No separate result | Checked once more, then shown as a question for a person |

OpenCodeReview lets the model explore the code with tools while it looks for problems. Slopslap selects the related code before the search, and offers more files during verification.

Atlassian's study of [RovoDev Code Reviewer](https://arxiv.org/html/2601.01129v1#S3) and [other research on checking review comments](docs/research.md#4-related-work) also shaped the approach.

The [architecture document](docs/architecture.md) covers the data model, workflows, security, and failure handling.

## Tech stack

| Area | Technologies | Why |
| --- | --- | --- |
| **Dashboard** | Next.js 16, React 19, Tailwind CSS 4, shadcn/ui, Kokonut UI, Motion | Server-rendered pages with accessible, animated components |
| **API and worker** | NestJS 12, TypeScript 7, Node.js 26, Zod | Shared modules across two processes, with validated model output |
| **Data** | PostgreSQL 18, Prisma 7 | Constraints and transactions protect the review state |
| **Background jobs** | Redis 8, BullMQ, Bull Board | Retries, concurrency, and queue inspection |
| **AI** | OpenRouter, measured with Claude Haiku 5.5. Also installed Claude Code or Codex | Models can be changed. OpenRouter enforces zero-retention routing |
| **Integrations** | GitHub App, Better Auth, Resend | Least-privilege repository access, sign-in, and alert emails |
| **Infrastructure** | Docker Compose, systemd, Caddy | One-command installation on one Linux machine, and updates that can go back |
| **Quality** | Vitest, GitHub Actions, pnpm workspaces | Tests against real PostgreSQL and Redis, and image and installer checks in CI |

## Engineering highlights

**Reliability**
- A [transactional outbox](docs/adr/0008-redis-and-bullmq.md) saves the review and its job together, so an accepted review survives a Redis outage.
- Workers hold leases and save checkpoints. [CI kills the worker](docs/setup.md#kill-the-worker) during reviews and checks that they continue, without a duplicate comment.
- Updates save a backup and migrate the database first. If something fails, the previous version keeps running. [CI installs, breaks, restores, and removes](docs/setup.md#installer) Slopslap on a new machine.

**Security and privacy**
- Access follows the [current GitHub permissions](docs/adr/0001-use-github-repository-permissions.md) of the user, checked by the API.
- Webhook signatures are verified against the original body. Detected secrets are removed before code goes to a model.
- Through OpenRouter, only model endpoints with zero data retention are used. Installed AI tools start without access to files or commands, and the terms of the user's own account apply. Repository text is treated as untrusted input, and its code never runs unless you switch on recordings.
- The dashboard and API only accept connections from the machine itself. Secrets from the setup are encrypted in the database, and [backups are encrypted](docs/adr/0018-encrypted-backups.md).

**Process**
- More than 1,000 automated tests cover the API, worker, and dashboard.
- [29 architecture decision records](docs/adr/) explain the options considered and their costs.
- [Requirements](docs/requirements.md) have IDs that link them to milestones and tests.

## Evaluation

A command-line tool runs the same pipeline on a labeled set of real open-source pull requests and saves every run, so scores can be recomputed without calling a model. The pilot has nine pull requests and 42 labeled defects.

| Measure, after verification | First design | Current design |
| --- | --- | --- |
| Precision | **77%** (17 of 22) | 55% (33 of 60) |
| Recall, without labels that came from the first run | 35% (13 of 37) | **49%** (18 of 37) |
| High-severity defects found | 58% (7 of 12) | **67%** (8 of 12) |
| Cost per pull request | **$0.04** | $0.13 |

The current design reviews smaller groups of files and searches twice. It finds more real defects, but also reports more that are wrong or not worth reading. Raising the precision again is the next step for the quality.

Later changes brought the cost down to about $0.06 per pull request. In the last run, the check kept all 33 known real defects, and let 14 of the 27 wrong claims pass that the check in the table had confirmed. Precision and recall on these nine pull requests were not measured again, because nobody has judged the new reports yet.

On the 50 pull requests of [Martian's public benchmark](https://github.com/withmartian/code-review-benchmark), Slopslap reached an F1 of 32, with 34% precision and 31% recall. That is rank 24 of 28 tools. The best has 59, and Claude Code 39. The search found 59% of the expected problems, as much as the best tools report, but the check then [confirmed only about half of them](docs/experiments.md#martians-public-benchmark).

**These results are provisional.** The table shows one run of each design with Claude Haiku 5.5 through OpenRouter. A model drafted the labels and judged the matches, no person has checked them yet, and the sample is small. The [experiment log](docs/experiments.md#63-first-pilot-runs) also records what did not work.

## Development

To work on the code, you need Node.js 26, pnpm 12.30.1, and Docker.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait                   # PostgreSQL and Redis
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
```

Fill in the empty values in both `.env` files as the [setup guide](docs/setup.md#4-configuration) explains. Real reviews need a GitHub App and an OpenRouter key. Then prepare the database and build:

```sh
pnpm --filter @slopslap/backend db:deploy     # apply migrations
pnpm build
```

Start each process in its own terminal:

```sh
pnpm --filter @slopslap/api start             # http://localhost:3000/health
pnpm --filter @slopslap/worker start          # reviews cost money on OpenRouter
pnpm --filter @slopslap/web dev --port 3001   # http://localhost:3001
```

The tests need only PostgreSQL and Redis, no keys:

```sh
pnpm typecheck
pnpm test
```

## Project structure

```text
apps/
  api/        NestJS API: sign-in, webhooks, scheduling, reports, operations
  worker/     Review pipeline, publishing to GitHub, and the evaluation tool
  web/        Next.js dashboard
packages/
  backend/    Prisma schema, migrations, shared rules, and backups
deploy/       Installer for Linux
docs/         Product, architecture, decisions, and experiments
```

## Documentation

| Document | What it covers |
| --- | --- |
| [Product](docs/product.md) | Users, workflows, and MVP scope |
| [Requirements](docs/requirements.md) | Behavior, permissions, and acceptance criteria |
| [Architecture](docs/architecture.md) | Components, data flow, security, and recovery |
| [Decision records](docs/adr/) | Alternatives and reasons for engineering choices |
| [Experiments](docs/experiments.md) | Evaluation method, results, and limits |
| [Dataset](docs/dataset.md) and [research](docs/research.md) | Sources, labeling, and model candidates |
| [Install](docs/install.md) | Install, update, back up, and remove Slopslap |
| [Development setup](docs/setup.md) | Configuration, tests, evidence, and troubleshooting |
| [Roadmap](docs/roadmap.md) | Milestones, release criteria, and risks |

## What's next

- Use the [self-hosted version](docs/install.md) with a real GitHub App and a real AI account
- Have people check the labels, then raise the precision and measure again
- Settle the license and the [terms of the AI providers](docs/adr/0021-use-installed-ai-tools.md#terms-of-the-providers), so that others can install it
- Later: [browser testing, visual evidence, and suggested fixes](docs/roadmap.md#6-future-roadmap)

## License

Slopslap has the [Apache License 2.0](LICENSE). You may use, change, and redistribute it, also commercially, if you keep the license and the [notice](NOTICE). It comes without a warranty. Version 0.1.0 was published before the license was added.

[Parts from other projects](THIRD_PARTY_NOTICES.md), datasets, and models keep their own licenses.

## Acknowledgements

The review pipeline was informed by [OpenCodeReview](https://github.com/alibaba/open-code-review) from Alibaba (Apache 2.0). The dashboard adapts components from [Kokonut UI](https://kokonutui.com) (MIT) and shows marks from [Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT). They belong to their owners, who have no part in Slopslap. The evaluation builds on [published research](docs/research.md#17-references) and on the [benchmarks and open-source projects](docs/dataset.md#2-data-sources) listed in the dataset document.
