<div align="center">

# Slopslap

**AI code review for GitHub pull requests that verifies its own findings before it reports them.**

[![CI](https://github.com/pratanflow/slopslap-code-review/actions/workflows/ci.yml/badge.svg)](https://github.com/pratanflow/slopslap-code-review/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12-E0234E?logo=nestjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-8-FF4438?logo=redis&logoColor=white)
![Kubernetes](https://img.shields.io/badge/Kubernetes-326CE5?logo=kubernetes&logoColor=white)

[Features](#features) · [Architecture](#architecture) · [Tech stack](#tech-stack) · [Engineering highlights](#engineering-highlights) · [Evaluation](#evaluation) · [Run it locally](#run-it-locally)

<img src="docs/images/hero.png" alt="Slopslap sign-in page with the headline: Slap the slop before you merge" width="850">

</div>

## Overview

AI makes it cheap to write a large pull request, but not to check one. Many AI reviewers add to the problem: they post plausible warnings that someone then has to disprove.

Slopslap is a GitHub App with a dashboard that separates **finding** a problem from **proving** it. One model call proposes defects. A second one checks each claim against the code and can ask for more files. The report shows what was confirmed, what remains an open question, and which files were not reviewed. A person always decides whether to merge.

> **Status:** The planned MVP features are built and run locally, in Docker, and in a local Kubernetes cluster. The next step is a [self-hosted version](#whats-next) that you install on your own Linux machine. The review quality is [still being measured](#evaluation).

## Features

- **Automatic reviews.** A push to a pull request starts a review. Rapid pushes are combined into one review of the latest revision.
- **Evidence for every finding.** Each defect names its location, trigger, impact, and the lines that support it.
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

## Architecture

The API and the worker are separate processes of one modular codebase. PostgreSQL is the source of truth. Redis only carries job IDs, so losing the queue does not lose a review.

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
    F -->|Confirmed| G[Report]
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
| **What it judges** | All comments of a file group together | Each claim on its own |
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
| **Infrastructure** | Docker, Kubernetes, Kustomize, kind | Repeatable releases that can be rehearsed locally |
| **Quality** | Vitest, GitHub Actions, pnpm workspaces | Tests against real PostgreSQL and Redis, and image and cluster checks in CI |

## Engineering highlights

**Reliability**
- A [transactional outbox](docs/adr/0008-redis-and-bullmq.md) saves the review and its job together, so an accepted review survives a Redis outage.
- Workers hold leases and save checkpoints. In a [rehearsal](docs/setup.md#18-m12-evidence) that killed both workers, all 10 interrupted reviews continued after about 60 seconds, without a duplicate comment.
- Releases migrate the database first. Release, rollback, and restoring a backup were rehearsed in a local cluster while reviews were running.

**Security and privacy**
- Access follows the [current GitHub permissions](docs/adr/0001-use-github-repository-permissions.md) of the user, checked by the API.
- Webhook signatures are verified against the original body. Detected secrets are removed before code goes to a model.
- Through OpenRouter, only model endpoints with zero data retention are used. Installed AI tools start without access to files or commands, and the terms of the user's own account apply. Repository text is treated as untrusted input.
- Backups are [encrypted with a public key](docs/adr/0018-encrypted-backups.md), so the machine that creates them cannot read them.

**Process**
- More than 1,000 automated tests cover the API, worker, and dashboard.
- [22 architecture decision records](docs/adr/) explain the options considered and their costs.
- [Requirements](docs/requirements.md) have IDs that link them to milestones and tests.

## Evaluation

A command-line tool runs the same pipeline on a labeled set of real open-source pull requests and saves every run, so scores can be recomputed without calling a model. The first pilot had nine pull requests and 42 labeled defects.

| Measure | All proposed defects | After verification |
| --- | --- | --- |
| Precision | 61% (22 of 36) | **77%** (17 of 22) |
| Recall | **48%** (20 of 42) | 38% (16 of 42) |
| Cost per pull request | $0.012 | $0.043 |

Verification removed most wrong reports, but also held back some real defects. **These results are provisional:** a model drafted the labels and judged the matches, no person has checked them yet, and the sample is small. The [experiment log](docs/experiments.md#63-first-pilot-runs) also records what did not work.

## Run it locally

You need Node.js 26, pnpm 12.30.1, and Docker.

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
deploy/       Kubernetes manifests with Kustomize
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
| [Setup](docs/setup.md) | Configuration, tests, and troubleshooting |
| [Roadmap](docs/roadmap.md) | Milestones, release criteria, and risks |

## What's next

- Have people check the labels, then measure the review quality again
- Improve the detection of defects in large pull requests
- **Make it self-hosted.** One command installs Slopslap on a Linux machine, and you set it up in the browser. It will review with the AI tools that are already installed there, such as Claude Code or Codex, and work without a public address. The [plan](docs/roadmap.md#m13--a-user-can-install-slopslap-on-their-own-machine) has four parts. Three are built: the worker can [review with an installed AI tool](docs/setup.md#review-with-an-installed-ai-tool), you can [set Slopslap up in the browser](docs/setup.md#set-up-in-the-browser), and it [notices changes without webhooks](docs/setup.md#how-slopslap-notices-changes).
- Later: [browser testing, visual evidence, and suggested fixes](docs/roadmap.md#6-future-roadmap)

## License

**All rights reserved.** The code is public so that you can read it as a portfolio project. It comes without a license to use, change, or redistribute it. Third-party software, datasets, and models keep their own licenses.

## Acknowledgements

The review pipeline was informed by [OpenCodeReview](https://github.com/alibaba/open-code-review) from Alibaba (Apache 2.0). The dashboard adapts components from [Kokonut UI](https://kokonutui.com) (MIT). The evaluation builds on [published research](docs/research.md#17-references) and on the [benchmarks and open-source projects](docs/dataset.md#2-data-sources) listed in the dataset document.
