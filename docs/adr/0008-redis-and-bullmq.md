# ADR 0008 — Dispatch review jobs through Redis and BullMQ

**Status** — Accepted  
**Date** — 2026-12-19

## Context

The API must acknowledge valid requests promptly. A review may take minutes, and a worker may stop after incurring inference costs or posting a GitHub comment. Losing an accepted job or repeating a completed step would undermine trust in the review.

## Decision Drivers

- Keep webhook and manual request latency independent of queue availability (NFR-PERF-003, NFR-PERF-004).
- Combine rapid pushes while preserving intentional re-reviews (FR-PR-002, FR-PR-004).
- Recover interrupted work within five minutes and preserve retry limits (NFR-REL-006, NFR-REL-007).
- Integrate with the existing NestJS worker and keep queue traffic separate from application queries.

## Considered Options

1. PostgreSQL with pg-boss.
2. Trigger.dev Cloud.
3. Self-hosted Trigger.dev.
4. Redis with BullMQ.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| pg-boss | Can enqueue jobs in the application transaction. | Queue activity shares database capacity with reports and review state. |
| Trigger.dev Cloud | Manages task execution and provides workflow diagnostics. | Adds a processing environment for repository content and usage-based costs. |
| Self-hosted Trigger.dev | Keeps workflow execution under operator control. | Adds a platform and supporting services to maintain. |
| Redis with BullMQ | Integrates with NestJS and isolates queue traffic. | Requires Redis operations and recovery across two stores. |

## Decision

Use Redis and BullMQ through `@nestjs/bullmq`. Start with one review queue and one standalone NestJS worker type. Use a PostgreSQL transactional outbox for dispatch and Bull Board for operator monitoring.

## Rationale

The maintainer already operates Redis and uses NestJS. BullMQ fits the approved worker boundary and lets queue capacity be managed independently. The outbox adds coordination work, but it lets the API commit a review and its dispatch request together during a Redis outage.

## Consequences

Treat delivery as at least once. Use an opaque job ID to load the authoritative state from PostgreSQL. An authorized re-review receives a new ID even when the commit is unchanged.

| Failure or event | Required behavior |
| --- | --- |
| Redis is down after API acceptance | Keep the outbox entry pending and retry dispatch when Redis recovers. |
| Dispatcher stops after enqueueing | Replay with the same ID. Atomically claim eligible work in PostgreSQL so concurrent deliveries cannot both start it. |
| Redis loses a dispatched job | Reconcile unfinished reviews with queue and worker state. Restore missing work after ruling out an active claim. |
| Worker stops after posting to GitHub | Check the publication outcome before writing again. Preserve completed assessments and usage records. |
| Duplicate push arrives during debounce | Keep the original deadline. Only a distinct current head restarts the 60-second window for that pull request. |

Carry the retry budget across redelivery and restarts. Allow at most two additional automatic review attempts for transient failures. Measure recovery at the first resumed processing step. Record a missed target if a provider delay or outage prevents resumption within 300 seconds.

Configure Redis persistence and `noeviction`. Monitor memory, pending outbox age, and stalled jobs. Restrict Bull Board to authorized operators and keep job data and errors free of repository content (NFR-OBS-004).

## Revisit Conditions

Compare pg-boss again if Redis operations and reconciliation cost more than workload isolation is worth. Reassess Trigger.dev if browser testing or fix agents introduce long waits for human approval. Review data handling and cost before moving any workload.

## References

- [Queue recovery](../architecture.md#55-queue-recovery)
- [Reliability requirements](../requirements.md#44-reliability)
- [NestJS queues](https://docs.nestjs.com/techniques/queues)
- [BullMQ production guidance](https://docs.bullmq.io/guide/going-to-production)
- [Bull Board](https://github.com/felixmosh/bull-board)
- [pg-boss transaction adapters](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md)
- [Trigger.dev hosting options](https://trigger.dev/docs/self-hosting/overview)
