# Slopslap

AI-assisted GitHub pull request review for solo developers and small teams.

**Project status** — In development. The dashboard, API, and worker start locally and in Docker, and the worker reviews pull requests with a model on OpenRouter. It writes a summary on the pull request, with a link to the full report, and comments on the lines of severe defects. The dashboard shows an overview, the review history and reports of each repository, and settings for administrators. Reviewers can rate findings there and dismiss intended behavior, which later reviews of the same pull request remember. There is no release.

[MVP scope](docs/product.md#9-mvp-scope) · [Architecture](docs/architecture.md) · [Evaluation protocol](docs/experiments.md) · [Development roadmap](docs/roadmap.md)

## Overview

Slopslap aims to help reviewers answer three questions before merging a change. What can go wrong? What evidence supports the claim? What still needs a human check?

The planned GitHub App will review the current revision, check each potential finding against available evidence, and explain the likely impact in plain language. A human decides whether to merge.

## Motivation

A large AI-assisted change can take longer to verify than to write. Reviewers may spend much of that time tracing callers, checking intended behavior, and investigating the same warning after each push. Slopslap will measure whether verification reduces that work while preserving defect detection.

## Features

The [MVP plan](docs/product.md#9-mvp-scope) covers four parts of the review workflow.

- Review ready pull requests and combine rapid pushes into one review of the latest revision.
- Check potential defects against relevant code and requirements. Keep optional maintainability advice separate.
- Update one GitHub summary per PR, disclose gaps in coverage, and add inline comments for verified Critical and High defects where the diff permits.
- Inspect review history, rate findings, and dismiss intended behavior until the relevant code or context changes.

## Demo

No live demo is available. This example illustrates the intended review behavior.

> **Claim** — The checkout form prevents the customer from submitting an order.
>
> **Evidence** — The form disables Submit until the shipping address is confirmed. The checkout requirement explicitly calls for that check.
>
> **Expected outcome** — Suppress the claim when the address is still unconfirmed. If the requirement is missing and intent remains unclear, flag the question for human verification. If the button remains disabled after all conditions are met, identify the failing guard and explain how it blocks checkout.

## Architecture

The [planned architecture](docs/architecture.md#5-container-diagram) separates request handling from background review. PostgreSQL records accepted work before the API acknowledges it. A dispatcher sends job IDs to BullMQ, and a worker checks the current revision again before publishing.

```mermaid
flowchart LR
    GH[GitHub] -->|Webhook| API[NestJS API]
    UI[Next.js dashboard] --> API
    API -->|Review and outbox entry| DB[(PostgreSQL)]
    DB -->|Pending work| D[Dispatcher]
    D --> Q[Redis and BullMQ]
    Q --> W[Review worker]
    W -->|Progress and results| DB
    W <-->|Review and verification| AI[OpenRouter]
    W -->|Summary and comments| GH
```

## AI Approach

The MVP design uses an LLM to propose findings and verify them against the reviewed revision. An uncertain claim can receive one additional assessment if new evidence and budget are available. The report keeps unresolved questions visible and discloses unreviewed files.

The [inference policy](docs/requirements.md#nfr-sec-006--protect-repository-content-during-external-inference) requires eligible zero-retention routes and prohibits training on product data. The [research plan](docs/research.md) evaluates lightweight verifiers separately using independently sourced examples.

## Benchmark Results

No experiments have run. The [experiment registry](docs/experiments.md#3-experiment-registry) defines ten planned comparisons and studies. The first comparison will measure how verification changes precision, recall, critical defect recall, latency, and cost on the same candidate findings. Developer time savings require a separate study with observed review sessions.

## Tech Stack

| Area | Selected technologies |
| --- | --- |
| Dashboard and API | Next.js, NestJS, TypeScript |
| Review worker and evaluation CLI | Standalone NestJS worker, shared TypeScript review pipeline |
| Storage and jobs | PostgreSQL, Prisma, Redis, BullMQ |
| Integrations | GitHub App, OpenRouter |
| Offline research | Python, PyTorch, Hugging Face |
| Packaging and deployment | Docker, local Kubernetes practice with kind, Kubernetes for early beta |

## Getting Started

To run the project, follow the [setup guide](docs/setup.md). For product context, read the [user journey](docs/product.md#8-core-user-journey) and [MVP scope](docs/product.md#9-mvp-scope). The [roadmap](docs/roadmap.md#2-milestones) defines each milestone and its acceptance checks.

## Configuration

The API needs a PostgreSQL connection. Copy [apps/api/.env.example](apps/api/.env.example) to `apps/api/.env`. The example values match the local database in [compose.yaml](compose.yaml). The worker needs its own file, a GitHub App, and an OpenRouter key, as the [setup guide](docs/setup.md#4-configuration) explains. The [integration requirements](docs/requirements.md#6-external-integrations) describe the planned boundaries for GitHub and OpenRouter credentials.

## Running Locally

With Node.js 26, pnpm 12.30.1, and Docker installed:

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait                   # PostgreSQL and Redis
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
pnpm --filter @slopslap/backend db:deploy     # apply migrations
pnpm build
```

Then start each process in its own terminal:

```sh
pnpm --filter @slopslap/api start             # http://localhost:3000/health
pnpm --filter @slopslap/worker start
pnpm --filter @slopslap/web dev --port 3001   # http://localhost:3001
```

The [setup guide](docs/setup.md) covers prerequisites, Docker images, and troubleshooting.

## Testing

Start PostgreSQL with `docker compose up -d --wait`, then run:

```sh
pnpm typecheck
pnpm test
```

The current tests cover API health and configuration, repository table constraints, worker startup and shutdown, and home page rendering. CI also builds the Docker images and smoke-tests them. See [how to add a test](docs/setup.md#6-add-a-test) for linking tests to requirements.

The [testing strategy](docs/architecture.md#16-testing-strategy) calls for deterministic fixtures and scripted provider responses so routine checks can run without production credentials or paid inference.

## Documentation

| Document | What it covers |
| --- | --- |
| [Setup](docs/setup.md) | Local development, configuration, tests, and troubleshooting |
| [Product](docs/product.md) | Users, workflows, MVP boundaries, and success measures |
| [Requirements](docs/requirements.md) | Permissions, behavior, acceptance criteria, and open questions |
| [Architecture](docs/architecture.md) | Components, data flow, recovery, deployment, and testing |
| [Decision records](docs/adr/) | Alternatives considered and reasons for engineering choices |
| [Research](docs/research.md) | Hypotheses, baselines, and model candidates |
| [Dataset](docs/dataset.md) | Source selection, annotation, privacy, and leakage prevention |
| [Experiments](docs/experiments.md) | Evaluation protocol, planned runs, and evidence needed for conclusions |
| [Roadmap](docs/roadmap.md) | Milestones, dependencies, release criteria, and risks |

## Roadmap

The [12 milestones](docs/roadmap.md#2-milestones) lead from a reproducible development setup to the maintainer's first GitHub review at M07 and an invitation-only beta at M12. Browser testing, video evidence, and user-requested fix PRs are [post-MVP directions](docs/roadmap.md#6-future-roadmap).

## License

**Proprietary. All rights reserved.** Slopslap is intended for private development. This repository grants no public license to use, modify, or redistribute the project's original code or documentation.

Third-party software, datasets, and model weights remain subject to their respective licenses.

## Acknowledgements

The design draws on prior work in [code review and finding verification](docs/research.md#17-references). The [dataset survey](docs/dataset.md#2-data-sources) credits the benchmark authors and maintainers whose work informed the pilot design.
