# ADR 0009 — Apply the disconnect window to confirmed repository removal

**Status** — Accepted  
**Date** — 2026-12-19

## Context

FR-REPO-004 defines recovery after an administrator disconnects a repository. A repository owner can also remove the repository from the GitHub App installation or uninstall the app. OQ-02 asks when the deletion clock starts in those cases.

## Decision Drivers

Stop access immediately, give administrators a predictable recovery period, and avoid extending retention through duplicate events.

## Considered Options

1. Apply the existing disconnect window.
2. Delete records immediately on confirmed removal.
3. Retain records until a separate disconnect request.

## Advantages and Disadvantages

| Option | Advantage | Disadvantage |
| --- | --- | --- |
| Same window | Gives every confirmed removal the same recovery path. | Requires protected storage during the window. |
| Immediate deletion | Minimizes retained data. | An accidental removal destroys review history. |
| Separate request | Preserves history until explicit action. | An uninstalled app may never receive that action. |

## Decision

Treat confirmed uninstallation as a disconnect for each affected repository. Apply the same rule to an individual repository removed from an installation. Use the original effective disconnect time for the 720-hour deadline. Preserve an earlier active deadline on repeated notifications.

## Rationale

Administrators can recover an accidental removal through the same authorized reconnection flow regardless of where the disconnect began.

## Consequences

Block access and stop work immediately. Restore only the same repository after authorized reconnection before expiry. Temporary suspension or unverifiable access blocks processing and disclosure without itself establishing permanent removal. Verify current installation state before applying a delayed event to a reconnected repository.

## Revisit Conditions

Revisit if GitHub event evidence cannot reliably distinguish suspension from removal or if retention obligations change.

## References

- [Recovery requirements](../requirements.md#fr-repo-004--retain-and-restore-disconnected-repository-data)
- [Data lifecycle](../architecture.md#73-data-lifecycle)
