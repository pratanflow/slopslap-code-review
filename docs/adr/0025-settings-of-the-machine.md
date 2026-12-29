# ADR 0025 — Change the domain and the machine from the dashboard

**Status** — Accepted  
**Date** — 2026-12-29

## Context

A [self-hosted Slopslap](0020-self-hosted-on-one-linux-machine.md) only opened on its own machine. A domain needed a reverse proxy that the user set up, and restarts, backups, and logs needed a terminal. The project owner wants to change these settings in the dashboard, as with Coolify.

## Decision Drivers

- One field and one button for a domain with HTTPS.
- A wrong setting must not lock anybody out.
- The API must not get access to Docker or to the machine, as in [ADR 0023](0023-update-from-the-dashboard.md).
- Existing installations get this with an update from the dashboard, without a terminal.

## Considered Options

| Question | Options | Choice |
| --- | --- | --- |
| How does a domain reach the machine? | Point it at the machine, or use a tunnel such as Cloudflare Tunnel | Point it at the machine. This needs no other account, and nobody else can read the traffic. It needs a public address. |
| Who gets the certificate? | Caddy, Traefik, or nginx with Certbot | [Caddy](https://caddyserver.com/docs/automatic-https). It gets and renews certificates by itself, with a file of a few lines. |
| One name or two? | One for the dashboard and one for the API, or one with a path for the API | One. The user adds one DNS record. |
| Who changes the machine? | The API, the worker, or the service of ADR 0023 | The service. It survives the restart of all other parts. |

## Decision

- The operator chooses a domain, starts a backup, a restart, or the reading of the logs in the dashboard. The API saves the task in `MachineTask` and records a security event. The worker writes it into `~/.slopslap/update/request`, and the service of ADR 0023 runs it.
- An empty file still means an update. Otherwise, it holds one of the words `domain`, `backup`, `restart`, and `logs`. Only `domain` takes a value, and the API, the worker, and the service each check that it is a domain.
- Caddy only runs with a domain. It listens on ports 80 and 443. `/backend` leads to the API, and everything else to the dashboard.
- The service first starts Caddy and waits for a valid certificate. Nothing else changes before that. The certificate authority only gives one if it reaches this machine at the domain, so this also tests the DNS record and the firewall. If it fails, the dashboard shows the reason that the authority gave.
- The addresses on `localhost` always keep working. The API therefore signs people in at two addresses, each with its own cookies.
- Slopslap cannot add a callback address to a GitHub App, because GitHub offers no API for it. The dashboard shows the address and opens the right page of GitHub.
- The worker starts the daily backup at the hour that the operator chose. Restoring stays in the terminal, because it replaces the data that the dashboard itself uses.
- Operators can add others by their GitHub username. Nobody can remove themselves or the person who set Slopslap up, so there is always one.

## Rationale

The dashboard can now cause more than an update, but still only a fixed list of harmless steps. The one value that it passes on has a narrow form and never reaches a shell as code.

## Consequences

- With a domain, everybody on the internet can open the sign-in page and send requests to the API. Before, only the machine itself could.
- Docker opens ports 80 and 443 by itself, even if `ufw` blocks them.
- A home router or WSL usually keeps the internet out. A domain then does not work without changes there.
- Certificates are public, so the domain appears in [public logs](https://letsencrypt.org/docs/ct-logs/).
- The logs of the last request stay in the database until the next one. They hold no secrets ([ADR 0016](0016-operational-records.md)), but the addresses of visitors can appear in those of Caddy.

## Revisit Conditions

Revisit if users without a public address need a domain, because only a tunnel helps them. Revisit if GitHub offers an API for callback addresses.

## References

- [Caddy, automatic HTTPS](https://caddyserver.com/docs/automatic-https)
- [Let's Encrypt, challenge types](https://letsencrypt.org/docs/challenge-types/)
- [Docker and ufw](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw)
- [GitHub, callback URLs of an App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url)
