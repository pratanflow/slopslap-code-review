# ADR 0011 — Reconstruct offline reviews from full Git clones

**Status** — Accepted  
**Date** — 2026-12-20

## Context

The research plan compares review quality under different context conditions. A claim about a missing guard may require evidence from a caller outside the diff. A later fix may reveal the answer. The collection process needs access to both while keeping them separate during evaluation.

## Decision Drivers

- Reproduce the change as it appeared at a specific review event.
- Allow cross-file retrieval without depending on live network requests during the benchmark.
- Keep later evidence and independent labels outside the reviewer's reach.

## Considered Options

1. Collect pull request data through the GitHub API alone.
2. Use the API for discovery and metadata, then keep a full Git clone per repository.
3. Fetch selected files and history on demand.

## Advantages and Disadvantages

| Option | Advantage | Disadvantage |
| --- | --- | --- |
| API only | Simple inventory and patch collection. | Reconstructing arbitrary repository context requires additional requests. |
| Full clone | Reuses local history across cases and supports repeatable context comparisons. | Increases initial transfer and storage. The cache can expose future revisions if isolation fails. |
| Selective retrieval | Reduces initial transfer and can reproduce the same inputs when complete. | Requires tracking missing objects and fetches across experimental conditions. |

## Decision

Use option 2 for dataset collection, research, and offline evaluation. Pin the historical review revisions and export an isolated workspace for each case. Keep reference evidence separate. Leave production retrieval open.

## Rationale

For the pilot, controlling which evidence a reviewer receives matters more than minimizing the first download. Reusing a clone allows multiple context conditions to start from the same revision.

## Consequences

The collector must verify that required revisions are available, including fork commits. The reviewer must have no access to the shared object store or later evidence. Record storage and collection costs alongside reconstruction failures.

## Revisit Conditions

Compare selective retrieval if measured transfer, storage, or preparation time limits coverage. Require identical pinned review inputs and passing isolation checks before changing the collection strategy.

## References

- [Collection procedure](../dataset.md#3-data-collection)
- [Research comparison controls](../research.md#83-comparison-controls)
- [Git clone options](https://git-scm.com/docs/git-clone)
- [GitHub branch comparisons](https://docs.github.com/en/pull-requests/reference/branches)
