# ADR 0015 — Read live review inputs selectively through the GitHub API

**Status** — Accepted  
**Date** — 2026-12-26

## Context

A live review needs the diff of one revision and code from other files, such as a guard that the changed code relies on. [ADR 0011](0011-full-clones-for-offline-review.md) chose full clones for offline work and left production retrieval open.

Slopslap handles private repositories. Every file that the worker reads must stay tied to the reviewed revision and be released when the review ends (FR-PR-003, NFR-SEC-002).

## Decision Drivers

- Read as little repository content as the review needs.
- Keep later commits and other repositories out of the review input.
- Leave no source code behind after completion, cancellation, failure, or a worker crash.

## Considered Options

1. Read the diff and selected files through the GitHub API.
2. Download the whole repository at the reviewed revision.
3. Keep a full Git clone of each repository.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| Selected files | Reads the least content. Needs no disk, so a crash leaves no files behind. | Uses one or more requests per file and counts against GitHub's rate limits. Finding callers of a changed function is difficult. |
| Whole revision | One download. Any file can be searched. | Reads unrelated code. Temporary files need cleanup, including after a crash. |
| Full clone | Fast repeated reviews and complete search. | Stores all code and later commits. Requires storage, updates, and deletion for each repository. |

## Decision

Use option 1 for live reviews. Read the diff by comparing two exact commits. Read other files at the reviewed commit. Hold all of it in the worker's memory for the duration of the review.

Offline work keeps using full clones under ADR 0011.

## Rationale

Most supporting evidence is code that the changed file imports, which can be found by following its imports. Limiting what is read reduces exposure more reliably than deleting it afterwards.

## Consequences

- Do not use GitHub's list of pull request files. It always describes the newest commit.
- Record a coverage gap when GitHub omits a diff. This happens for large and binary files.
- GitHub lists at most 300 files in a comparison. Record a gap at that limit.
- A claim that depends on an unknown caller may remain unresolved. Since 2026-12-28, the model can choose up to five more files before it looks for defects, and an uncertain check up to three. It chooses from a list of at most 300 names, sorted by how close they are to the change. The names go to the model, but the content of the other files does not.
- Since 2026-12-30, the worker also reads up to 60 of the closest files to [find callers by their imports](../architecture.md#who-uses-the-changed-code). At most four per bundle go to the model. The others are forgotten at once. Each read is a request to GitHub.
- Since 2026-12-30, an uncertain check can also name functions and classes. The worker reads up to 60 more files per review to [find them](../architecture.md#names-that-a-check-looks-up). Files in Java, Go, Ruby, and other languages can now be found and chosen too, although their imports are not followed.
- Since 2026-12-28, the review also reads `AGENTS.md`, `CLAUDE.md`, and the files that declare packages, in the folders of the changed files and above. They can state rules that the change must follow.
- Offline results with full repository context may not predict live quality. Report the context condition with each result.

## Revisit Conditions

Revisit if missing callers cause many unresolved or incorrect findings, or if request limits delay reviews.

## References

- [Review pipeline](../architecture.md#10-ai-review-pipeline)
- [GitHub commit comparison API](https://docs.github.com/en/rest/commits/commits#compare-two-commits)
- [GitHub API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
