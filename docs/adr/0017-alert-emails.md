# ADR 0017 — Email alerts to operators with Resend

**Status** — Accepted  
**Date** — 2026-12-28

## Context

Operators must hear about a blocked inference route and a missed recovery deadline (NFR-OBS-004). Nobody watches the operations page all day, so an alert has to reach them elsewhere. Alerts must not hold repository content, and an outage can affect many reviews at once.

## Decision Drivers

- Reach operators without another tool to run.
- Never lose an alert because a service was down.
- Send no repository content to another company.
- Do not flood the inbox during an outage.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Email with the Resend SDK | Works for everyone. One API key. Ignores a repeated request with the same key. | Another company processes addresses and alert data. Needs a verified domain. |
| 2. Discord webhook | One URL, no account for the sender. | Every operator needs Discord. |
| 3. Own mail server | No other company. | Work to run, and its mail often counts as spam. |

## Decision

Use option 1.

- Save each alert in PostgreSQL first, with a review ID, the step, the failure category, and the time. A unique key allows one alert for each attempt and kind.
- Look for new events in the traces of the last 24 hours, once a minute. This also finds events from an outage of the API.
- Send all unsent alerts in one email, at most every 15 minutes. An alert stays unsent until Resend accepts the email.
- Only one API process sends at a time. The idempotency key is a hash of the email, so a crash after sending does not send it twice.
- Without the settings, alerts only appear on the operations page.

## Consequences

- Resend gets the addresses of the operators, the ID of a review, and the kind, step, and time of a failure. It gets no repository name, code, or finding.
- Resend can accept an email that never arrives. The operations page has a button that sends a test.
- If the whole API is down, no email is sent. An outside monitor can watch `/health/ready`.

## Revisit Conditions

Revisit if operators need a schedule for who is on duty, if email is too slow, or if Resend changes how it handles data.

## References

- [Observability](../architecture.md#14-observability)
- [Resend: send an email](https://resend.com/docs/api-reference/emails/send-email)
