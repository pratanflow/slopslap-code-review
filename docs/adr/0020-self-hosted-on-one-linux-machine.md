# ADR 0020 — Install Slopslap on the user's own Linux machine

**Status** — Accepted  
**Date** — 2026-12-28

## Context

[ADR 0010](0010-kubernetes-for-early-beta.md) planned one hosted beta on Kubernetes that the maintainer operates for invited users. The project owner now wants users to install Slopslap on their own machine, set it up in the browser as with Coolify, and use the AI tools that are already installed there. No hosted version was ever released.

## Decision Drivers

- One command installs it, and everything else happens in the browser.
- The AI tools and their sign-in belong to a user account of the machine ([ADR 0021](0021-use-installed-ai-tools.md)).
- Keep the tested database, queue, and recovery.
- A new installation must not be open to strangers.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Everything in Docker | One way to install and update. | Containers do not see the AI tools of the machine. Mounting their sign-in files would hand credentials to Slopslap. |
| 2. Everything directly on the machine, with SQLite | Smallest installation, like Paseo. | Replaces PostgreSQL, Redis, and the recovery that is built on them. |
| 3. Worker on the machine, the rest in Docker | The worker starts the AI tools as the user who signed in. The database and queue stay as they are. | Two kinds of processes to install and update. |

## Decision

Use option 3.

- An installer script checks the machine, starts the dashboard, API, PostgreSQL, and Redis with Docker Compose, and installs the worker as a systemd service. The worker runs as the user who installs Slopslap, not as root.
- By default, the dashboard and API only listen on the machine itself. PostgreSQL and Redis never listen on another address. To open the dashboard from another computer, use an SSH tunnel, a private network with HTTPS, or a [domain with HTTPS](0025-settings-of-the-machine.md).
- The installer prints a link with a setup code that works once. The code is in the part of the address after `#`, which browsers do not send to servers, so it reaches no log. The page sends it to the API and removes it from the address. Setup needs this code, so a stranger who finds the address first cannot take over the installation.
- There is no separate password. Setup connects GitHub, and the first GitHub account that signs in with the setup code becomes the operator. [Repository permissions](0001-use-github-repository-permissions.md) still decide who sees which review.
- An update migrates the database first, as in [ADR 0019](0019-kustomize-and-migration-first-releases.md), and saves a backup before that.
- The installer builds the images on the user's machine. Published images would be faster, but need a release process first. Since [ADR 0028](0028-publish-images.md), it only builds what it cannot download.
- The worker is unpacked from its image together with Node.js, so both parts always have the same version, and the user does not install Node.js.
- The private key of the backups stays in the settings on the machine, unlike in [ADR 0018](0018-encrypted-backups.md). Otherwise the user would have to keep a passphrase before the first start. The encryption still protects copies of the backups elsewhere.

## Rationale

The worker is the only part that calls a model, so only the worker has to run outside Docker. The other parts keep their tested images.

## Consequences

- This replaces ADR 0010. The hosted beta is not planned any more. The Kubernetes files stayed as a tested example until [ADR 0027](0027-remove-kubernetes.md) deleted them.
- Each installation holds its own data. The maintainer operates nothing for users and sees none of their reviews.
- The worker has the rights of the user. [ADR 0021](0021-use-installed-ai-tools.md) limits what the AI tools may do.
- The user is responsible for the machine, its disk encryption, and copies of the backups.
- Others need a license to install Slopslap. Since 2026-12-29, it has the [Apache License 2.0](../../README.md#license).

## Revisit Conditions

Revisit if most users have trouble with Docker, or if a hosted version is wanted again.

## References

- [Coolify installation](https://coolify.io/docs/get-started/installation)
- [Paseo, running the daemon](https://github.com/getpaseo/paseo/blob/main/public-docs/server/running-the-daemon.md)
- [T3 Code installation](https://github.com/pingdotgg/t3code/blob/main/docs/user/install.md)
