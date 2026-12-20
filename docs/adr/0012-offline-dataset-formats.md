# ADR 0012 — Separate source records from derived training tables

**Status** — Accepted  
**Date** — 2026-12-20

## Context

The same review claim can be evaluated with several inputs. A maintainer must be able to inspect the original annotations and reproduce the tables used by an experiment without exposing answers to the reviewer.

## Decision Drivers

- Preserve human judgments and the exact context associated with each assessment.
- Support repeatable training and analysis across TypeScript and Python cases.
- Detect schema drift and unintended changes during conversion.

## Considered Options

1. Use JSONL throughout collection, annotation, and analysis.
2. Preserve JSONL source records and derive validated Parquet tables.
3. Store all research records in a relational database.

## Advantages and Disadvantages

| Option | Advantage | Disadvantage |
| --- | --- | --- |
| JSONL throughout | Easy to inspect individual records. | Repeated analyses must parse source records and apply consistent types. |
| JSONL and Parquet | Keeps annotations inspectable and supplies typed tables for training. | Requires a reproducible conversion step and checks for data loss. |
| Relational database | Enforces relationships across records. | Adds database setup and snapshot management to offline reproduction. |

## Decision

Keep raw records and annotations in separate JSONL files. Validate records with Pydantic and export derived Parquet tables for training and analysis. Use YAML for configuration and Git for configuration history and pinned repository revisions.

## Rationale

The team can inspect a disputed judgment in the source records and rebuild the corresponding training row from the same inputs. Stable IDs connect each derived row to its evidence.

## Consequences

Correct annotations at the source and regenerate affected exports. Validate links across records separately from field types. Keep evaluator-only evidence outside model inputs. Dataset artifact versioning remains open for Section 14.

## Revisit Conditions

Reassess the storage model if concurrent annotation causes conflicting edits or conversion costs prevent repeatable evaluation at the measured dataset size.

## References

- [Dataset schema](../dataset.md#4-data-schema)
- [Historical review workspaces](0011-full-clones-for-offline-review.md)
- [Evidence available to the verifier](../research.md#92-evidence-available-to-the-verifier)
