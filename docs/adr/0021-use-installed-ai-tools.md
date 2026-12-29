# ADR 0021 — Review with the AI tools installed on the machine

**Status** — Accepted. The terms of the providers are still open.  
**Date** — 2026-12-28

## Context

[ADR 0002](0002-use-openrouter-for-mvp-inference.md) sends every request through OpenRouter, which needs its own key and credit. Users of a [self-hosted Slopslap](0020-self-hosted-on-one-linux-machine.md) often already have Claude Code or Codex installed and signed in. T3 Code and Paseo work with these tools in the same way.

These tools are agents. They can read files and run commands, but Slopslap only needs an answer in a fixed form. The code under review is untrusted and may contain instructions for the model.

## Decision Drivers

- Use what the user already has and pays for.
- Code under review must not be able to read files or run commands on the machine.
- Follow the terms of each provider.
- Keep one pipeline for all models.

## Considered Options

| Option | Benefits | Costs |
| --- | --- | --- |
| 1. Start the installed command for each question | The tool keeps its own sign-in. It can answer in the form of a JSON Schema. | Starting a process takes time. Options differ and can change between versions. |
| 2. Use the agent SDK of each provider | Typed interface. | Anthropic does not allow products to offer its subscription sign-in through the SDK without approval. |
| 3. Use the Agent Client Protocol | One protocol for many tools. | Made for working in a project with tools, which must be off here. |
| 4. Only OpenRouter | Exists already and enforces zero data retention. | Needs another account and credit. |

## Decision

Use option 1 for Claude Code and Codex, and keep OpenRouter as a choice. The operator chooses one of them in the dashboard. Slopslap never switches to another one by itself.

Rules for every installed tool:

- Start the unmodified command of the user. Never read, copy, or save its credentials.
- Setup may install a missing tool with the official installer of its maker, and start the tool's own sign-in. Slopslap takes the place of the browser only to pass on the address of the sign-in page. It accepts only pages of the provider that send their answer to `localhost`, so the answer goes from the browser straight to the tool. Slopslap never asks for a code or a token.
- Start it in a new empty folder, with a small set of environment variables that holds no secret of Slopslap. Pass the code through standard input, not as an argument that other users of the machine can see.
- Switch off its tools, MCP servers, hooks, and project instructions. Do not save the session on disk.
- Offer a tool only after a test shows that a request with hostile instructions can neither read a file nor run a command. Repeat the test for new versions.
- Check the answer against the schema as before. Secrets are still removed from the code first.

| | Claude Code | Codex |
| --- | --- | --- |
| Command | `claude -p` | `codex exec` |
| Fixed form | `--output-format json --json-schema` | `--json --output-schema` |
| Limits | `--tools ""`, `--safe-mode`, `--strict-mcp-config`, `--max-turns` | Read-only sandbox without approvals, `--ignore-user-config`, `--ignore-rules`, and the shell and other tools switched off |
| No saved session | `--no-session-persistence` | `--ephemeral` |
| Usage | Tokens, and an estimated cost, which is not saved | Tokens, no cost |
| Limit of the plan | Says when it ends | Only says so in words, so the wait is fixed |

[A check](../setup.md#check-the-installed-ai-tools) with a simulated hostile model passed on 2026-12-28 with Claude Code 2.1.358 and Codex 0.180.0. Without the options, the same model read a file and ran a command. Codex still offers its tool for patches, which the sandbox stops, and still reads the user's own `AGENTS.md`. `--bare` of Claude Code is no alternative, because it ignores the subscription sign-in.

### Terms of the providers

[Anthropic](https://code.claude.com/docs/en/legal-and-compliance) does not let developers "route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users". The same page says that this does not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". Slopslap starts that binary on the user's machine and never touches the sign-in. Whether this covers automatic reviews is **not confirmed**. An API key in Claude Code avoids the question.

The page also says that Anthropic "does not permit third-party developers to offer Claude.ai login into their own applications", and that developers may not "collect, store, or intermediate Claude.ai credentials or session tokens". Since 2026-12-29, setup starts `claude auth login` for the user, which opens Anthropic's own page. Whether a button that does this counts as offering the login is **not confirmed** either.

The terms of OpenAI for automatic use of a ChatGPT plan have **not been checked** yet.

Both must be clear before a public release. Until then, only the maintainer uses a subscription this way.

### Privacy

OpenRouter still requires zero data retention and no training. With an installed tool, Slopslap cannot enforce either. The terms and settings of the user's own account apply. For example, [Anthropic](https://code.claude.com/docs/en/data-usage) keeps data of Free, Pro, and Max accounts for 30 days, or for five years if the user allows training. Setup will show this before a repository is connected, and an operator must confirm it. Until setup exists, choosing the tool in the configuration counts as the confirmation, and the dashboard describes both ways.

## Rationale

The rest of the pipeline only needs a question and an answer in a fixed form. All model calls already go through one class of the worker, so another way to ask changes little else.

## Consequences

- This replaces ADR 0002 as the only route. Its privacy rules still apply to OpenRouter.
- Limits of a subscription can stop reviews for hours. A review must wait and continue instead of failing.
- Quality depends on the chosen model. The [measured results](../experiments.md) used one model through OpenRouter and do not apply to others.
- A cost can be missing or only estimated, and a subscription charges nothing per review. The dashboard must say so.

## Revisit Conditions

Revisit if a provider forbids this use, if a tool can no longer be limited, or if starting processes makes reviews too slow.

## References

- [Claude Code without interaction](https://code.claude.com/docs/en/headless)
- [Options of `codex exec`](https://github.com/openai/codex/blob/main/codex-rs/exec/src/cli.rs)
- [Claude Code in Paseo](https://github.com/getpaseo/paseo/blob/main/public-docs/providers/claude-code.md)
