# ADR 0024 — Record confirmed defects in a sandbox

**Status** — Accepted  
**Date** — 2026-12-29

## Context

A report describes a defect in words and links to code. People who do not know the code cannot easily judge it, for example that a double click pays twice. The project owner wants evidence that is easy to look at, such as a video or a picture, and wants the model to spend as few tokens on it as possible.

[NFR-SEC-007](../requirements.md#nfr-sec-007--limit-the-effects-of-untrusted-model-inputs-and-outputs) forbade running code of a repository. The [roadmap](../roadmap.md#v13--visual-evidence) planned recordings for later, and asked to define the limits of a sandbox first.

## Decision Drivers

- The evidence shows what the real code did, not what a model imagines.
- Code under review and scripts of a model reach neither the machine, nor its secrets, nor a network.
- Few tokens and little time for each recording.
- It works without a setup for each repository, and can later use a whole repository.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Let the model draw a diagram or an animation | Safe. Works for every language. | Shows only what the model believes, so it proves nothing. |
| 2. Give an agent a browser and a terminal | Can explore any application. | Many turns with screenshots cost far more tokens. The agent has tools while it reads untrusted code. |
| 3. Start the complete application of the repository | Closest to production. | Needs its packages, database, and secrets, and a setup for each repository. |
| 4. The model writes one short script, and a fixed program does the rest | One question for each defect. The model gets no tools. | Parts such as a server or a database are replaced. Only code that runs alone can be shown. |

## Decision

Use option 4, for confirmed defects only, and only if the operator switches it on with `slopslap recordings on`.

- `apps/recorder` offers the script a few functions, such as `render`, `click`, `race`, `server`, and `check`. It bundles the script with the real code, moves the pointer, draws the timeline, compares the results, and saves a WebM and a PNG. The model never sees a picture.
- The model gets the defect and at most 40,000 characters of code. If the script does not work, or shows nothing, the model learns why and can correct it once.
- A recording only counts if the file of the defect was part of what ran. The recorder reads this from the bundle, not from the model.
- Each script runs in a new container without a network, capabilities, a writable disk, or environment variables of Slopslap. Memory, processors, processes, and time are limited. The worker checks the form and size of the output.
- The code is mounted as a folder that cannot be written. Today it holds the files that the review has read. It can hold a whole repository without a change to the recorder.
- A recording never changes a verdict. If the defect does not happen in it, the report says so.
- The recording is in PostgreSQL with its finding, so that the same permissions, backups, and deletion apply. GitHub only gets a sentence, because its API cannot attach files and a link would need a public address.

## Rationale

The expensive part of a recording is not the idea but the work around it, which is the same each time. A fixed program does that work without tokens. In the [check with a real model](../setup.md#record-defects), a recording cost less than $0.002.

## Consequences

- NFR-SEC-007 now allows running code of a repository, but only in this sandbox and after the operator agreed. [NFR-SEC-010](../requirements.md#nfr-sec-010--isolate-code-that-is-recorded) defines it.
- The model writes the script and the replacements, and can get them wrong. The report therefore shows both, and says that parts were replaced.
- Code under review runs next to the check and could fake its result. It cannot reach anything, but a hostile pull request can make a recording worthless.
- A container shares the kernel of the machine. A flaw in the kernel or in Docker could let code escape.
- Only JavaScript and TypeScript can be recorded, and pages only with React. Defects that need a real database, a real browser setup, or the styles of the application have no recording.
- At most three defects of a review are recorded. The summary waits for them, usually less than a minute, so reviews take longer.
- The recorder needs a user who may use Docker without `sudo`, and an image of about 1.3 GB.
- Each recording adds some hundred kilobytes to the database and its backups.

## Revisit Conditions

Revisit if whole repositories are stored, which [ADR 0015](0015-selective-retrieval-for-live-reviews.md) rules out today, if other languages are needed, if several people who do not trust each other share a machine, or if recordings often show something wrong.

## References

- [Docker run options for limits and privileges](https://docs.docker.com/reference/cli/docker/container/run/)
- [Playwright videos](https://playwright.dev/docs/videos)
