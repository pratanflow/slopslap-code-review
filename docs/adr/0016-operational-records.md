# ADR 0016 — Keep review traces in PostgreSQL and write logs as JSON lines

**Status** — Accepted  
**Date** — 2026-12-27

## Context

Operators must follow a review from its triggering event to its publication and see which step failed (NFR-OBS-001, NFR-OBS-003). A review passes through the API, Redis, and one or more workers, and can take several attempts. Operational records must never hold repository content, and each kind has its own expiry (NFR-OBS-004, NFR-OBS-005). The hosting for the beta is not chosen yet.

## Decision Drivers

- Connect all events of a review across processes and attempts.
- Make it hard to record repository content by accident.
- Expire traces after exactly 14 days, and test this with a controlled clock.
- Add no service that one maintainer must operate, and send no data to another company.

## Considered Options

1. Traces in PostgreSQL, and logs as JSON on standard output.
2. OpenTelemetry with a self-hosted collector and trace store.
3. A hosted monitoring service.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| PostgreSQL and JSON lines | Typed columns leave no place for text. Expiry is a query. Works the same in development, tests, and any hosting. | No ready-made trace viewer. Adds writes to the application database. |
| OpenTelemetry, self-hosted | Standard format with many tools. | Several more services to operate. Automatic instrumentation can record queries, URLs, and error messages, which can hold content. |
| Hosted service | Viewer and alerts included. | Another company processes operational data. Recurring cost. Expiry depends on its plans. |

## Decision

Use option 1.

- Save each finished step of a review as a row with its attempt, operation, outcome, failure category, and times. The row has no text field.
- Give each HTTP request a random ID. Store it with the review that the request leads to, and add it to every log event, also in the worker.
- Write one JSON object per log event to standard output. Whatever runs the process collects and expires it.
- Never log the message of an error, because libraries repeat values in it. Log its class, its code, and where it happened. Messages about settings are the exception, because they never include the value.

## Rationale

The steps of a review are few and known, so a general tracing system would add more to operate than it explains. A fixed set of columns also protects content better than filtering text afterwards.

## Consequences

- A failed write of a trace is logged and never affects the review.
- Traces are deleted with their repository. That happens 30 days after it was disconnected at the earliest, when its traces have already expired.
- Some errors are harder to diagnose without their message. Reproduce them locally with synthetic data.
- The deployment must collect the logs and delete them after 30 days.
- The dashboard server does not use this format. It holds no review data.

## Revisit Conditions

Revisit if traces slow down the application database, if operators need to follow requests through more services, or if the chosen hosting includes a trace store that meets the privacy rules.

## References

- [Observability](../architecture.md#14-observability)
- [Observability requirements](../requirements.md#nfr-obs-001--trace-review-execution)
- [OWASP Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
