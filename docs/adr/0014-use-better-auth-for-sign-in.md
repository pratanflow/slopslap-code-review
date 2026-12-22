# ADR 0014 — Use Better Auth for sign-in and sessions

**Status** — Accepted  
**Date** — 2026-12-22

## Context

[ADR 0003](0003-use-a-github-app.md) selected one GitHub App for sign-in and repository integration. It left open how the API implements the OAuth flow and sessions. Mistakes in these flows can expose private review reports, and little of the work is specific to Slopslap.

## Decision Drivers

- End a session immediately at sign-out (FR-AUTH-003, NFR-SEC-001).
- Run authentication tests without a live service (NFR-MAINT-002).
- Keep identity data in the application database, where ratings can reference it.
- Limit the security code that one maintainer must own.

## Considered Options

1. Better Auth with the Prisma adapter.
2. Clerk.
3. A custom OAuth and session implementation.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| Better Auth | Supports GitHub Apps. Stores users and sessions in PostgreSQL. | Slopslap must configure, upgrade, and test it. Its NestJS integration is community maintained. |
| Clerk | Supports GitHub Apps. Provides hosted user management and prebuilt UI. | Adds an external service to sign-in and to authentication tests. Most of its features exceed the MVP's single sign-in method. |
| Custom implementation | Gives full control and adds no dependency. | The maintainer must own OAuth, cookie, and session security. |

## Decision

Use Better Auth in the API for GitHub sign-in, sessions, and sign-out. Store its records in PostgreSQL through Prisma.

Use Better Auth's `user` table as the only user table. Add a Slopslap field to it only when a feature needs one value per user. Keep repositories and other one-to-many data in separate tables.

Better Auth establishes who the user is. Slopslap still decides which repositories that user can access under [ADR 0001](0001-use-github-repository-permissions.md).

## Rationale

The MVP needs one sign-in method and sessions that can be revoked. Better Auth covers both within the existing database. A hosted service would add a dependency without removing the repository permission checks, which are the harder part of access control.

## Consequences

- Use Prisma 7. The Better Auth adapter does not yet support Prisma 8.
- Identify a GitHub user by the stable account ID, not the username, which can change.
- Block user input for any added field that the user must not control.
- Do not store repository permissions on the user. GitHub remains the authority.
- Keep the session cookie cache off. With the cache on, a revoked session can remain usable until the cache expires.
- Better Auth stores OAuth tokens unencrypted by default. Encrypt them, or avoid storing them if no feature needs them.
- Before release, check whether session tokens are readable in the database and record how that risk is handled.

## Revisit Conditions

Revisit if customers require single sign-on or hosted user management, or if Better Auth blocks a required Prisma or NestJS upgrade.

## References

- [Authentication requirements](../requirements.md#31-authentication-and-authorization)
- [Better Auth GitHub provider](https://www.better-auth.com/docs/authentication/github)
- [Better Auth session management](https://www.better-auth.com/docs/concepts/session-management)
- [Better Auth Prisma adapter](https://www.better-auth.com/docs/adapters/prisma)
- [Clerk GitHub connection](https://clerk.com/docs/authentication/social-connections/github)
