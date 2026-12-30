# ADR 0029 — Take over results that a push did not affect

**Status** — Accepted  
**Date** — 2026-12-30

## Context

Every push to a pull request starts a new review. Until now, it asked the model about the whole change again, even if the push touched one file of twenty. This costs the same each time. It also changes the report for no reason, because a model rarely gives the same answer twice.

[FR-FEEDBACK-002](../requirements.md#fr-feedback-002--dismiss-intended-behavior-within-one-pull-request) already needs to know whether the code around a finding is the same. The worker computes a hash for it: the base commit, the diffs of a bundle, and the diffs of all bundles that are linked to it.

## Decision Drivers

- Never show a result for code that has changed, or whose guards, callers, or requirements have changed.
- Pay only for what a push touches.
- Let a person get a complete new review.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Review everything after each push | Simple. A second try can find something new. | Costs the same each time. Findings come and go without a reason. |
| 2. Take over finished bundles with the same hash | Uses what exists. A small push costs little. | What the first review missed stays missed. |
| 3. Review only the difference between two pushes | The least code. | A model does not see how the new lines fit into the rest of the change. |

## Decision

Use option 2 for reviews that start by themselves. A bundle is taken over if all of this is true:

- An earlier review of the same pull request has a bundle with the same files, the same base commit, and the same hash.
- The bundle and all its claims are finished, and nothing failed.
- The models and the versions of the prompts are the same.
- No claim cites a changed file that the hash does not cover.

A review that a person requests starts from the beginning, unless it continues an unfinished one.

## Consequences

- The copies keep the outcome, the evidence, the dismissal, the inline comment, and the recording. Ratings stay with the earlier finding, because the overview counts them.
- A changed document, package file, lock file, or file in an unsupported language counts as linked to everything, so the whole change is reviewed again. So does a new base commit.
- Results can come from a review that was cancelled because of the next push, as long as the bundle was finished.
- Bundles from before this decision have no model, so they are never taken over.
- NFR-REL-002 still holds for a recovery, which only continues a review of the same revision.

## Revisit Conditions

Revisit if people often ask for a new review because the earlier one missed something, or if a result is ever shown for code that has changed.
