# ADR 0022 — Ask GitHub for changes, and give each installation its own GitHub App

**Status** — Accepted, with open checks  
**Date** — 2026-12-28

## Context

Reviews start when GitHub sends a webhook. A [self-hosted Slopslap](0020-self-hosted-on-one-linux-machine.md) usually runs on a machine that GitHub cannot reach. It also cannot share one GitHub App, because the private key of the app would have to be on every machine.

## Decision Drivers

- Works without a public address.
- Setup without copying IDs and keys by hand.
- The same rules for scheduling and duplicates as before.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Only webhooks | Exists already. Fast. | Needs a public address with HTTPS. |
| 2. Send webhooks through a relay of the maintainer | Fast, and needs no public address. | The maintainer would operate a service that sees the events of all users. |
| 3. Ask GitHub regularly, with webhooks as an option | Works everywhere. No other service. | A review starts later. Uses part of the request limit of GitHub. |

## Decision

Use option 3.

- The API asks GitHub about once a minute for open pull requests of the connected repositories. Unchanged answers are requested with an `ETag`. It only works with the same token, so the check keeps a token for 50 minutes.
- A new or changed revision takes the same path as a webhook, so an event that arrives in both ways starts one review.
- The same check finds repositories that were removed from the installation, and lost permissions.
- With a public address, the operator can also switch on webhooks. The regular check stays on and finds missed events.
- Setup creates a private GitHub App for each installation with the [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest). The user confirms it on GitHub, and Slopslap receives the ID, secrets, and private key. They are encrypted before they are saved. If the operator does not switch on webhooks, the manifest names no webhook at all.

## Rationale

A delay of about a minute matters little, because a review takes minutes and pushes already wait 60 seconds for the next one.

## Consequences

- The start of a review can be about a minute later than with webhooks.
- Many repositories use more of the request limit. Below a fifth of the limit, the check runs every five minutes. If GitHub names a time to wait, all repositories of the installation wait.
- What was open before a repository was connected is not reviewed until it changes. Otherwise, connecting a repository could start many reviews at once.
- The credentials move from files to the database. The key that encrypts them stays outside the database and its backups, so a restore needs both.

**Not confirmed yet.** Whether GitHub accepts an address on the user's own machine as the return address of the manifest, and an app without an active webhook. The documentation names `hook_attributes.active`, but not these cases. If GitHub refuses, setup falls back to entering the values by hand. Setup was built on 2026-12-28, but only tested with a simulated GitHub, so both questions are still open.

## Revisit Conditions

Revisit if the request limit is reached in normal use, or if a delay of a minute bothers users.

## References

- [Rate limits of the GitHub REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- [Conditional requests](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests-if-appropriate)
