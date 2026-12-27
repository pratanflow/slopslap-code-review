# ADR 0018 — Encrypt backups with a public key and keep them for 14 days

**Status** — Accepted  
**Date** — 2026-12-27

## Context

A backup holds private findings and encrypted GitHub tokens. Someone with a copy of the storage must not be able to read it (NFR-SEC-003). A backup must also not bring back data that Slopslap had to delete (FR-REPO-004, NFR-OBS-005). The hosting for the beta is not chosen yet, so no provider's backup can be assumed.

## Decision Drivers

- The computer that makes backups must not be able to read them.
- Notice every change to a file before anything is restored.
- Deleted data and ended sessions stay gone.
- Work on Windows, Linux, and in CI without more tools than PostgreSQL has.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. `pg_dump`, encrypted by a small Node.js command | One key pair. Works everywhere. No other tool. | Slopslap defines the file format. |
| 2. `pg_dump` with `age` or `openssl` | Known format. | Another tool on every computer. PowerShell can damage binary pipes. |
| 3. Backup of a hosting provider | Less work. Can restore any moment. | Needs a provider. The provider often holds the key. |

## Decision

Use option 1 until the hosting is chosen.

- Each file has its own AES-256-GCM key, wrapped with a 3072-bit RSA key (OAEP, SHA-256). The private key has a passphrase and is kept apart from the backups.
- The authentication covers the whole file, including its time. Restoring first checks all of it, and then fills an empty database in one transaction.
- Sessions, sign-in states, traces, and alerts are left out.
- Backups are deleted after 14 days, and older ones are refused.

## Rationale

The 14 days protect the 30-day deletion. Data that was deleted at the end of its recovery window belongs to a repository that was already disconnected when any backup of the last 14 days was made. The backup knows this time, so the API deletes the data again after a restore.

## Consequences

- Without the private key or its passphrase, all backups are lost.
- Everything since the last backup is lost. Run it at least once a day.
- A repository that was disconnected after the backup is connected again after a restore. Its administrator must disconnect it once more.
- Security events and daily numbers stay in a backup for up to 14 days after they expire. The API deletes them right after a restore.
- Users sign in again after a restore.

## Revisit Conditions

Revisit when the hosting is chosen, or if losing up to a day of reviews is not acceptable.

## References

- [Secrets and stored data](../architecture.md#113-secrets-and-stored-data)
- [Protect data in transit and at rest](../requirements.md#nfr-sec-003--protect-data-in-transit-and-at-rest)
- [OWASP Cryptographic Storage](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
