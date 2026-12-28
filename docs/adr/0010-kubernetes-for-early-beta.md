# ADR 0010 — Deploy the early beta on Kubernetes

**Status** — Superseded by [ADR 0020](0020-self-hosted-on-one-linux-machine.md)  
**Date** — 2026-12-19

## Context

[ADR 0006](0006-docker-and-local-kubernetes.md) selected Docker and local practice with kind. The early beta now needs an orchestration target for the dashboard, API, and standalone worker.

## Decision Drivers

Practice Kubernetes operations on the beta workload, adjust worker capacity independently, and exercise interruption recovery during releases.

## Considered Options

1. Use Coolify and Docker for the early beta and practice Kubernetes locally.
2. Run the early beta on Kubernetes.
3. Defer orchestration until workload measurements are available.

## Advantages and Disadvantages

| Option | Advantage | Disadvantage |
| --- | --- | --- |
| Coolify | Familiar deployment workflow for the maintainer. | Kubernetes exercises remain separate from beta releases. |
| Kubernetes | Exercises workload placement, rollouts, and recovery in the beta environment. | Adds cluster access, networking, maintenance, and incident response work. |
| Defer | Avoids an early platform commitment. | Leaves the deployment and recovery exercises without a shared target. |

## Decision

Use Kubernetes for the early beta application workloads. Continue packaging them with Docker and using kind for optional local practice.

## Rationale

The maintainer explicitly prioritized operating Kubernetes during the beta. Independent workload rollout and recovery drills make that learning goal concrete. Capacity measurements are still pending.

## Consequences

Plan a release and rollback exercise that interrupts an active review. Verify recovery and single publication. Cluster provider, management model, workload sizing, and placement of PostgreSQL and Redis remain open. Routine application tests must still run without a cluster.

## Revisit Conditions

Reassess the platform if maintenance time, cost, or incident recovery prevents the team from meeting beta targets.

## References

- [Deployment architecture](../architecture.md#15-deployment-architecture)
- [Reliability requirements](../requirements.md#44-reliability)
