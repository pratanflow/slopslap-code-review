# ADR 0027 — Remove the Kubernetes files

**Status** — Accepted  
**Date** — 2026-12-30

## Context

[ADR 0020](0020-self-hosted-on-one-linux-machine.md) replaced the hosted beta on Kubernetes with an installation on one Linux machine. The Kubernetes files stayed as a tested example. No installation uses them, but changes to the images, settings, and processes had to keep them working. The README named Kubernetes among the technologies, so readers could believe that they need it.

## Decision Drivers

- Only keep what somebody uses.
- Do not lose a check that matters for installations.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Keep the files as an example | Shows a tested deployment. | Work for each change, and 30 minutes of CI at most each week. Confuses readers. |
| 2. Move them to another repository | Nothing here depends on them. | They stop working after the next change, and nobody notices. |
| 3. Delete them | Nothing to maintain. | A hosted version would have to start from the Git history. |

## Decision

Use option 3. The last version is in commit [`d37568c`](https://github.com/pratanflow/slopslap-code-review/tree/d37568c/deploy/kubernetes).

The rehearsal in the cluster also checked behavior that installations need. These checks remain:

| Behavior | Check now |
| --- | --- |
| Reviews continue after a worker is killed, and nothing is published twice | `apps/api/bench/recovery.rehearsal.ts` kills the built worker. CI runs it with the tests, so more often than before. |
| A failed migration changes nothing, and the previous version works with the migrated database | `scripts/installer-test.sh` |
| A backup brings back the data | `scripts/installer-test.sh`, and `apps/api/test/backup.spec.ts` |

## Consequences

- Releases without an interruption are not tested any more. An installation has one API and one worker, so an update always stops them for a moment.
- That a restore brings back no expired repository is only checked in parts: the restore, and the deletion after 30 days.
- The network rules and the restricted rights of the cluster are gone. The installer test checks that the ports are only open on the machine itself.
- PostgreSQL and Redis inside a cluster no longer count as a private network, so a connection to `*.svc.cluster.local` needs encryption.

## Revisit Conditions

Revisit if Slopslap is hosted for several users, or if one machine is not enough.
