# ADR 0023 — Update from the dashboard through a service of the machine

**Status** — Accepted  
**Date** — 2026-12-29

## Context

A [self-hosted Slopslap](0020-self-hosted-on-one-linux-machine.md) was only updated with `slopslap update` in a terminal, which also asked for the password of the user. Nobody noticed a new version without looking for it. The project owner wants to see new versions in the dashboard and install them with one click, as with Coolify.

## Decision Drivers

- One click, without a terminal and without a password.
- The dashboard must not decide what is installed. Otherwise, whoever takes over the session of an operator could run any program on the machine.
- The API must not get access to Docker or to the machine.
- The same steps as in the terminal, with the same way back.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Give the API access to Docker | Common. Needs no other service. | Access to Docker is as strong as root, and the API is the part that answers requests from the network. |
| 2. The worker updates Slopslap | Needs no other service. | The update replaces the worker, and systemd ends everything that the worker has started. |
| 3. A service of the machine that waits for a request | Survives the restart of all parts. Uses the tested update. | The installer needs `sudo` once more, for two more files of systemd. |

## Decision

Use option 3.

- Once an hour, the worker asks GitHub for the newest [release](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases). It only offers a release that is ahead of the installed version.
- The operator starts the update in the dashboard. The API saves the request in `SoftwareUpdate`, and records it as a security event.
- The worker creates the empty file `~/.slopslap/update/request`. `slopslap-update.path` notices it, and systemd starts `slopslap-update.service`.
- The service runs the same update as `slopslap update`, as the user who installed Slopslap. It writes each step to `~/.slopslap/update/state`, and the worker passes it on to the dashboard.
- The request has no content. A file with content asks for another task of [ADR 0025](0025-settings-of-the-machine.md). The service looks for the newest release of the official repository itself, so the dashboard can only choose the time.
- The worker belongs to the user, and systemd starts it again when it ends. The update therefore ends the worker instead of asking systemd to restart it, and needs no `sudo`.
- If a version changes the files of systemd, the dashboard asks for `slopslap update` in a terminal. No permission for `sudo` without a password is stored.
- `slopslap update` also installs the newest release. Without any release, it installs `main` as before, and the dashboard offers nothing.

## Rationale

The part that is reachable from the browser gets no new rights. It only leaves a note, and what the note can cause is fixed on the machine.

## Consequences

- A new version reaches the installations only after the maintainer publishes a release. A merge into `main` is not enough.
- Whoever can publish a release, or change `install.sh` on `main`, can run programs on every machine that updates. This was already the case for `slopslap update`. Releases are not signed.
- `NoNewPrivileges` keeps the service from using `sudo`, but it is no strong limit. The user may use Docker, and access to Docker is as strong as root.
- Everything that runs as this user can create the request file. It could also run `slopslap update` directly, so this gives it nothing new.
- An existing installation needs `slopslap update` in a terminal once, to install the service.
- The hourly question tells GitHub the address of the machine, and which commit is installed.

## Revisit Conditions

Revisit if others may publish releases, if updates should be installed without a click, or if others may push images. Since [ADR 0028](0028-publish-images.md), an update downloads them and skips the build.

## References

- [systemd path units](https://www.freedesktop.org/software/systemd/man/latest/systemd.path.html)
- [Docker daemon attack surface](https://docs.docker.com/engine/security/#docker-daemon-attack-surface)
- [GitHub REST API, latest release](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)
