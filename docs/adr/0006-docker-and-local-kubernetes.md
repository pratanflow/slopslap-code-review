# ADR 0006 — Package applications with Docker and practice Kubernetes locally

**Status** — Accepted for Docker. [ADR 0027](0027-remove-kubernetes.md) ends the local practice with Kubernetes.  
**Date** — 2026-12-19

## Context

The dashboard, API, and worker have separate startup and scaling needs. The maintainer wants to learn Kubernetes while keeping routine development simple. Production hosting remains open.

## Decision Drivers

- Give application processes repeatable runtime environments.
- Practice deployment and interruption recovery locally.
- Keep routine tests independent of cluster availability (NFR-MAINT-002).

## Considered Options

1. Use Docker alone.
2. Use Docker with an optional local Kubernetes cluster through kind.
3. Require Kubernetes for local development and production.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| Docker alone | Few local dependencies. | Provides no Kubernetes practice. |
| Docker with kind | Supports local deployment exercises using the application images. | Local cluster configuration needs maintenance. |
| Required Kubernetes | Uses a common orchestration interface across environments. | Adds setup and operational work before production needs are known. |

## Decision

Package the dashboard, API, and worker with Docker. Use kind as an optional local Kubernetes learning environment. Leave production orchestration and hosting undecided.

## Rationale

Restarting a worker during a review is a useful exercise for both Kubernetes practice and Slopslap's recovery requirements. Developers can still run ordinary application tests without starting a cluster.

## Consequences

Use a local exercise to interrupt a worker after it claims a job. Check that eligible work resumes within five minutes and that retrying produces a single summary. Passing this exercise alone cannot establish production capacity or availability.

## Revisit Conditions

Reassess orchestration when production hosting, recovery needs, operating cost, and measured workload are known.

## References

- [Runtime boundaries](../architecture.md#5-container-diagram)
- [Reliability requirements](../requirements.md#44-reliability)
- [kind documentation](https://kind.sigs.k8s.io/)
