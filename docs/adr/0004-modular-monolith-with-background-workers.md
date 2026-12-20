# ADR 0004 — Use a modular monolith with background workers

**Status** — Accepted  
**Date** — 2026-12-19

## Context

Slopslap must acknowledge webhooks and manual requests promptly while a review may take minutes. Accepted work must survive interruptions. A solo developer maintains the MVP, including an offline evaluation CLI that needs to exercise the same review logic.

## Decision Drivers

- Keep request handling responsive during five concurrent reviews (NFR-PERF-003, NFR-PERF-004, NFR-SCALE-001).
- Resume interrupted work and avoid duplicate publications (NFR-REL-003, NFR-REL-007).
- Reuse review logic across production and offline evaluation (FR-EVAL-003, NFR-MAINT-002).

## Considered Options

1. Run request handling and review jobs in one application process.
2. Organize one backend into modules and run review workers in separate processes.
3. Deploy independently owned services for individual capabilities.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| Single process | Simple startup and local debugging. | Review execution and request handling share a failure boundary and scale together. |
| Modular monolith with workers | Reuses domain logic and allows worker capacity to change independently. | Requires durable job coordination and compatibility between API and worker versions. |
| Microservices | Allows independent releases and storage ownership per service. | Adds network failure modes, service authorization, and coordination across deployments. |

## Decision

Build a modular backend in one codebase. Run the API and review workers in separate processes. Organize modules by business capability, use one primary database, and hand off review jobs through a durable queue. Reuse the review pipeline in the offline evaluation CLI. Keep model training separate from production execution.

## Rationale

Review execution has a different workload and recovery lifecycle from interactive requests. A process boundary lets operators adjust review concurrency without duplicating the API. The approved workload does not justify a separate service for each business capability.

## Consequences

- The API must be able to recover accepted work after a crash. The queue implementation must address failures between storing review state and scheduling work.
- Workers may encounter repeated deliveries. Publication and usage accounting must tolerate retries.
- A shared database remains a shared failure and contention point. Each module owns its writes, and schema changes must accommodate active API and worker versions.
- The queue may use the primary database or separate infrastructure. This decision selects no queue product, database engine, programming language, or hosting topology.

## Revisit Conditions

Revisit if measured contention persists after tuning worker concurrency, if a capability needs stronger isolation, or if independent release requirements justify service boundaries.

## References

- [Architecture drivers](../architecture.md#2-architecture-drivers)
- [Performance targets](../requirements.md#41-performance)
- [Recovery requirements](../requirements.md#44-reliability)
- [Offline evaluation](../requirements.md#39-evaluation-and-metrics)
