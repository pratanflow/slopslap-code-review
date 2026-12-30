# ADR 0019 — Describe deployments with Kustomize and migrate before each release

**Status** — Superseded by [ADR 0027](0027-remove-kubernetes.md), except for the order: migrate first, then update. [ADR 0020](0020-self-hosted-on-one-linux-machine.md) keeps it for installations.  
**Date** — 2026-12-28

## Context

[ADR 0010](0010-kubernetes-for-early-beta.md) selected Kubernetes. The provider is not chosen yet, but the deployment must be tested before users depend on it. A release changes the database and three apps, and a failure in between must not stop the running version.

## Decision Drivers

- Test the same files locally, in CI, and in the beta.
- Keep the choice of a provider open.
- A failed release leaves the previous version running.
- Few tools to learn and update.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Kustomize and a short script | Part of `kubectl`. Plain Kubernetes files. | The script has to order the steps. |
| 2. Helm chart | Orders steps with hooks and keeps a release history. | Templates are harder to read. Made for software that others install. |
| 3. GitOps with Argo CD or Flux | The cluster follows the repository by itself. | Another service to run and secure for one small beta. |
| 4. Migrate when the API starts | No separate step. | Every start needs rights to change the schema. A failed migration shows up as a broken app. |

## Decision

Use option 1.

- `deploy/kubernetes/base` holds what all environments share. An overlay adds the settings, versions, and storage.
- `scripts/release.sh` runs the migration as a job. Only if it succeeds, it replaces the apps one by one.
- Secrets are created in the cluster and never saved in the repository. Each app gets only the secrets that it needs.
- A daily job saves an encrypted backup ([ADR 0018](0018-encrypted-backups.md)). The cluster has only the public key. `scripts/restore.sh` adds the private key for the time of a restore.
- Containers run without root, special rights, or a writable file system. Nothing accepts connections unless a network policy allows it.
- A stopping worker gets 180 seconds to finish its reviews. Another worker takes over the rest after the lease of 60 seconds, which stays within the 300 seconds of NFR-REL-007.

## Rationale

The files stay readable and work with any provider. CI can rehearse a complete release in a kind cluster at no cost.

## Consequences

- During a release, the old version runs with the new schema. A migration must not remove or rename what the previous version uses. Do that one release later.
- A rollback releases an earlier overlay. It does not undo migrations.
- A changed secret needs a manual restart.
- The cluster must enforce network policies. Some providers do this only if it is switched on.

## Revisit Conditions

Revisit if several environments drift apart, or if releases by hand become frequent or cause errors.

## References

- [Deployment architecture](../architecture.md#15-deployment-architecture)
- [Kustomize](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/kustomization/)
- [Pod security standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)
