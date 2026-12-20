# ADR 0007 — Use PostgreSQL with Prisma ORM and Prisma Migrate

**Status** — Accepted  
**Date** — 2026-12-19

## Context

A pull request can have multiple reviews of the same revision. Each review can produce several findings. Reviewers can independently change or withdraw their ratings. Reports must reflect the current ratings, while the evidence attached to a finding may vary across review configurations.

## Decision Drivers

- Preserve distinct manual reviews of the same revision (FR-PR-004).
- Enforce one current rating per reviewer and finding (FR-FEEDBACK-001).
- Aggregate feedback across reviews without counting withdrawn or superseded ratings (FR-EVAL-002).
- Keep schema changes reviewable across the TypeScript API and worker.

## Considered Options

1. PostgreSQL with Prisma ORM, Prisma Migrate, and JSONB.
2. MongoDB with Mongoose.
3. PostgreSQL with direct SQL and hand-written migrations.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| PostgreSQL with Prisma | Foreign keys protect references. Generated TypeScript types and migration files make model changes visible in code review. | Some queries need custom SQL. JSON values still need runtime validation. |
| MongoDB with Mongoose | Embedding can simplify reading a whole review. Compound unique indexes can enforce one rating per reviewer and finding. | When ratings and findings live in separate collections, application code must maintain references between them. |
| PostgreSQL with direct SQL | Gives precise control over queries and schema changes. | The team must keep query results, application types, and migration scripts aligned. |

## Decision

Use PostgreSQL as the primary database. Use Prisma ORM for routine application queries and Prisma Migrate for versioned schema changes. Store identifiers, relationships, and fields used by business rules in relational columns. Use JSONB for variable evidence and model metadata that the retention policy permits.

## Rationale

If a worker attempts to save a finding for a missing review, a foreign key lets PostgreSQL reject the write regardless of which process issued it. A uniqueness constraint can prevent duplicate current ratings even when two requests arrive together. Prisma lets both processes work from the same schema while evidence formats evolve independently.

## Consequences

- Keep review identity distinct from the commit SHA. A manual re-review can legitimately produce new findings for the same commit.
- Validate the contents of JSONB fields before storing them. Promote a field to a typed column when a business rule depends on it.
- Review generated migration SQL for compatibility with active API and worker versions. Account for connections from both processes when sizing the database pool.
- The queue implementation and physical table design remain open.

## Revisit Conditions

Revisit Prisma if routine changes repeatedly require custom SQL that duplicates the generated client. Reassess the storage model if measured review or reporting workloads miss their targets after query and index tuning.

## References

- [Application storage](../architecture.md#54-application-storage)
- [Manual re-review](../requirements.md#fr-pr-004--request-a-manual-re-review)
- [Finding feedback](../requirements.md#fr-feedback-001--rate-a-finding-in-the-dashboard)
- [Feedback metrics](../requirements.md#fr-eval-002--calculate-feedback-metrics)
- [Prisma PostgreSQL type mappings](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/postgresql)
- [MongoDB referential integrity](https://www.mongodb.com/docs/manual/data-modeling/data-consistency/)
