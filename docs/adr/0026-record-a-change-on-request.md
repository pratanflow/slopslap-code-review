# ADR 0026 — Record what a pull request does, on request

**Status** — Accepted  
**Date** — 2026-12-29

## Context

[ADR 0024](0024-record-confirmed-defects.md) records confirmed defects. A pull request that adds a feature often has none, so nobody sees whether the feature does what its author promises. The project owner wants a video of the feature for those pull requests where somebody asks for it, and wants the model to spend as few tokens on it as possible.

## Decision Drivers

- No cost unless somebody asks.
- The video tests what the author promises. It does not advertise the change.
- As much of the work as possible is done by a program, because that costs no tokens and gives the same result each time.
- The same sandbox as before, without new access.

## Considered Options

| Question | Options | Choice |
| --- | --- | --- |
| When? | For every pull request, or with a button | A button in the report, for people with write access. |
| Who explores the change? | An agent that looks at screenshots, or one question for a script | One question. Each screenshot of an agent costs more tokens than a whole script. |
| What does the model get? | The files, or a selection by a program | A selection. A program follows the imports, shows the changed files, only the exports of others, and the names of missing packages. |
| What happens after a push? | Ask again, or run the earlier script | The earlier script, if the description and the exports of the changed files are the same and everything in it is still as expected. |

## Decision

- The API saves the request in `ChangeRecording`. The worker looks for requests every three seconds, and nobody has to keep the page open. A stopped recording counts as failed and does not start again by itself.
- The model gets the title and the description of the pull request, and at most about 24,000 characters of code. It answers with a script of two or three checks and with what the script does not show. It is asked to think only a little, if the model has such a setting.
- The program repairs what models often forget: an import, or to wait for a step or an answer. It finds a button by a similar name. Stand-ins for common packages, such as `next/link`, `lucide-react`, and `sonner`, are part of the recorder.
- A script that does not run, or that runs no changed code, is corrected once. **A check that is not as expected is never a reason to ask again**, because the model could change the check until it passes. The report shows it, and says that either the change or the script is wrong.
- A finished video in which everything is as expected stays. A new one can be requested after a failure, or if something was not as expected.
- The recording is only in the dashboard. It changes no finding, no status, and no comment on GitHub.

## Rationale

The [check with a real model](../setup.md#record-a-change) needed one question and 2,900–4,900 tokens for each video. It found the planted mistake in a change that does not do what its description promises. Repairs by the program made more of a difference than instructions: before them, about every third script had to be corrected or read the page too early.

## Consequences

- The provider of the AI now also gets the title and the description of the pull request. Detected secrets are removed from them before, as from code.
- The model writes both the steps and what is expected. It can choose easy checks, so the list of what is not shown matters, and the script is always visible.
- Servers and databases are replaced, and styles are left out. The video does not show that the whole application works, and it does not look like it.
- Only JavaScript and TypeScript can be recorded, and pages only with React.
- Something that is only visible during a request, such as a loading indicator, is easily missed, because a check waits for the answer.
- Each video adds some hundred kilobytes to the database and its backups.

## Revisit Conditions

Revisit if people often press the button and get no video, if the checks prove to be too easy, or if whole applications can run ([V1.2](../roadmap.md)).
