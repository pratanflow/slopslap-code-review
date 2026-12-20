# ADR 0001 — Use GitHub repository permissions for MVP access

**Status** — Accepted  
**Date** — 2026-12-18

## Context

The MVP supports GitHub repositories. Review reports can expose source code and project context even after a user loses access to the original repository.

## Decision Drivers

- Respect repository access changes.
- Avoid duplicate membership administration for solo developers and small teams.
- Keep the MVP limited to one Git provider.

## Considered Options

1. Derive access from GitHub repository permissions.
2. Manage independent workspace membership and roles in Slopslap.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| GitHub permissions | Reuses existing membership and permissions. | Depends on current GitHub authorization data and provider-specific semantics. |
| Independent workspaces | Supports product-specific roles across providers. | Requires additional membership management and reconciliation with repository access. |

## Decision

Use GitHub repository permissions as the authority for MVP access. Apply the [access boundaries](../requirements.md#access-boundaries) to repository data and derived reports. The MVP will not maintain independent workspace grants.

## Rationale

The target users already manage repository access in GitHub. The approved MVP has no requirement for independently managed teams or cross-provider roles.

## Consequences

Slopslap must account for permission changes after sign-in. The requirements still need to define action-level permissions and behavior when authorization cannot be confirmed. This decision leaves the integration type and token mechanism open.

## Revisit Conditions

Revisit if additional Git providers, cross-repository workspaces, or independently delegated administration become requirements.

## References

- [MVP scope](../product.md#9-mvp-scope)
- [GitHub repository roles for an organization](https://docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization)
- [GitHub guidance on authentication and authorization](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
