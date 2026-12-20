# ADR 0003 — Use a GitHub App for sign-in and repository integration

**Status** — Accepted
**Date** — 2026-12-18

## Context

[ADR 0001](0001-use-github-repository-permissions.md) established GitHub as the authority for repository access. Slopslap also needs to review pull requests when no user is signed in.

## Decision Drivers

- Keep automated work independent of individual user sessions.
- Restrict access by repository and operation.
- Support event delivery and review comments through one integration.

## Considered Options

1. Register a GitHub App for both user authorization and repository installations.
2. Register an OAuth App using delegated user access for repository operations.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| GitHub App | Supports selected repositories, fine-grained permissions, and installation webhooks. | Requires separate handling of user authorization, installation access, and credential lifecycles. |
| OAuth App | Provides a user-centered authorization flow. | Background work depends on delegated user access and requires separate webhook management. |

## Decision

Use one GitHub App. Authorize users through the app's OAuth flow. Use user access tokens for GitHub operations on a user's behalf and installation access tokens for automated review work.

## Rationale

An installation gives the review service its own authorization for selected repositories. Keeping user authorization separate preserves the access rules in ADR 0001 without requiring an active user session for each review.

## Consequences

Track installation access independently from sign-in. Protect credentials, recheck authorization, and handle revocation and suspension. Verify the minimum permissions and event subscriptions against each required operation before implementation. The MVP does not require a separate OAuth App.

## Revisit Conditions

Revisit if additional Git providers become necessary or the required repository policies cannot be enforced through the GitHub App.

## References

- [External integrations](../requirements.md#61-github)
- [GitHub Apps and OAuth Apps compared](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)
- [GitHub App best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
