# ADR 0005 — Use TypeScript for the application and Python for model research

**Status** — Accepted  
**Date** — 2026-12-19

## Context

The [modular monolith](0004-modular-monolith-with-background-workers.md) needs a web dashboard, an API, a background worker, and a benchmark CLI. A benchmark must exercise the same review rules as a live job. Model experiments need a separate training toolchain.

## Decision Drivers

- Keep the application maintainable for one developer.
- Make benchmark comparisons reproducible (FR-EVAL-003 through FR-EVAL-005).
- Allow the MVP to ship while model experiments continue.

## Considered Options

1. Use TypeScript for the application and CLI, with Python for model research.
2. Use TypeScript for the dashboard and API, with Python for the worker, CLI, and research.
3. Use a TypeScript dashboard with a Python backend, CLI, and research tools.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| TypeScript application | API, worker, and CLI can import shared domain code. | Running a future Python model in production would require an integration decision. |
| Python worker | The worker and CLI can use research libraries directly. | API and worker must coordinate job contracts across languages. |
| Python backend | Backend and research tools can share a language. | Requires a different backend framework and development workflow from the maintainer's usual NestJS setup. |

## Decision

Build the dashboard with Next.js and the API with NestJS. Run the worker as a standalone NestJS application. Use TypeScript for all three processes and the evaluation CLI. Use Python, PyTorch, and Hugging Face for model research.

## Rationale

The MVP calls hosted models. Its worker primarily coordinates retrieval, inference, verification, and publication. Sharing TypeScript code lets the CLI run that same sequence with benchmark inputs and a different destination for results.

## Consequences

- Keep review logic independent of HTTP requests, queue consumers, and GitHub publication so the CLI can invoke it directly.
- Record the pipeline version and configuration for each benchmark. Keep experiment dependencies outside the live review runtime.
- A trained classifier or verifier needs separate evaluation and approval before production integration.

## Revisit Conditions

Revisit the worker language or model integration boundary if a validated model requires local inference or measured runtime constraints prevent the worker from meeting review targets.

## References

- [Container diagram](../architecture.md#5-container-diagram)
- [Evaluation requirements](../requirements.md#39-evaluation-and-metrics)
- [Research configurations](../research.md#81-configurations)
- [NestJS standalone applications](https://docs.nestjs.com/standalone-applications)
