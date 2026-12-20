# ADR 0013 — Version dataset artifacts on Hugging Face Hub

**Status** — Accepted  
**Date** — 2026-12-20

## Context

Slopslap needs to move prepared datasets between collection, training, and evaluation environments. Repeating an experiment requires the same files and split assignments even after new annotations arrive.

## Decision Drivers

- Make dataset uploads and retrieval straightforward for a solo maintainer.
- Reproduce experiments using a specific dataset revision.
- Keep source repositories, training exports, and evaluator evidence within their respective access boundaries.

## Considered Options

1. Git with local manifests and checksums.
2. DVC with Git and object storage.
3. Hugging Face Hub dataset repositories.

## Advantages and Disadvantages

| Option | Advantage | Disadvantage |
| --- | --- | --- |
| Git and manifests | Simple local workflow. | Moving and locating large artifacts requires separate coordination. |
| DVC and object storage | Gives the maintainer control over storage placement. | Requires configuring a remote and coordinating dataset and code revisions. |
| Hugging Face Hub | The research workflow can upload datasets and load a pinned revision through the same ecosystem. | External hosting requires checks on permissions, access, and availability. |

## Decision

Use Hugging Face Hub for eligible dataset artifacts. Record the repository ID and full commit hash for each experiment. Continue using Git for code, configuration, and historical source revisions under [ADR 0012](0012-offline-dataset-formats.md).

Keep all Slopslap dataset repositories private during the initial phase, including synthetic data and final test artifacts. Restrict access to reference answers separately from access to review inputs.

## Rationale

The maintainer prioritizes simple transfers between environments. Pinning the Hub revision lets a later run retrieve the intended release even when the default branch advances.

## Consequences

Verify file checksums and split membership after retrieval. Check source permissions for external hosting even when the destination is private. Any future public release requires a separate decision covering the specific artifacts and their redistribution rights.

## Revisit Conditions

Reassess storage if hosting restrictions, access isolation, transfer costs, or availability prevent reproducible use of the approved artifacts.

## References

- [Dataset versioning](../dataset.md#14-dataset-versioning)
- [Upload a dataset](https://huggingface.co/docs/datasets/en/upload_dataset)
- [Download a specific revision](https://huggingface.co/docs/huggingface_hub/en/guides/download)
