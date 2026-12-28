# ADR 0002 — Use OpenRouter for MVP inference

**Status** — Superseded in part by [ADR 0021](0021-use-installed-ai-tools.md), which adds installed AI tools. The rules below still apply to OpenRouter.  
**Date** — 2026-12-18

## Context

The MVP uses LLMs for review and finding verification. Requests can contain private code. The project owner selected OpenRouter for this phase.

## Decision Drivers

- Keep the MVP manageable for a solo developer.
- Preserve the no-training policy across inference providers.
- Measure review quality, latency, and cost before committing to model infrastructure.

## Considered Options

1. Use an external inference API through OpenRouter.
2. Operate a self-hosted model.
3. Support both routes in the MVP.

## Advantages and Disadvantages

| Option | Advantages | Disadvantages |
| --- | --- | --- |
| OpenRouter | Avoids operating model servers for the MVP. | Sends selected context outside Slopslap and introduces provider policy, pricing, and availability dependencies. |
| Self-hosted | Gives the operator direct control over inference infrastructure. | Requires provisioning, serving, and maintaining models. |
| Hybrid | Supports different deployment needs. | Requires testing and operating two inference paths. |

## Decision

Route MVP code reviews and finding verification through OpenRouter. The model and selection of eligible downstream providers remain open. This decision does not constrain offline experiments with independently sourced datasets.

**Retention decision (2026-12-18)** — Require ZDR for all repositories. Alternatives considered were ZDR for private repositories only and allowing temporary retention under a no-training policy. A single rule avoids relying on repository visibility to decide which content can be retained. It may reduce available endpoints and affect latency or cost. Require `provider.zdr: true` and `provider.data_collection: "deny"` on every repository inference request, including retries and fallbacks. If no eligible endpoint is available, stop the review without relaxing either control.

## Rationale

The external route lets the MVP focus on the review workflow and evaluation pipeline. Its suitability for private code depends on enforcing the approved data policy for every request.

## Consequences

Apply [NFR-SEC-006](../requirements.md#nfr-sec-006--protect-repository-content-during-external-inference) across initial and fallback routes. Record the actual model and provider when available for evaluation. Slopslap's local deletion policy cannot guarantee deletion by third parties. Disclose retention exceptions separately.

## Revisit Conditions

Reassess the route if privacy requirements cannot be enforced, provider limits prevent meeting measured performance or cost goals, or validated local models justify self-hosting.

## References

- [OpenRouter provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)
- [OpenRouter data collection](https://openrouter.ai/docs/guides/privacy/data-collection)
- [OpenRouter Zero Data Retention](https://openrouter.ai/docs/guides/features/zdr)
