# Slopslap Software Architecture

**Document status** — Approved

## 1. Overview

Slopslap helps solo developers and small teams review GitHub pull requests. The [MVP](product.md#9-mvp-scope) checks candidate findings against available code and project context, publishes evidence on GitHub, and provides a dashboard for review history and feedback. A human decides whether to merge.

### System responsibilities

- **Repository access.** Use [GitHub permissions](adr/0001-use-github-repository-permissions.md) to authorize each user. Keep user sessions separate from the [GitHub App installation](adr/0003-use-a-github-app.md) that receives events and performs background reviews.
- **Review and reporting.** Review the current revision and verify candidate findings through [OpenRouter](adr/0002-use-openrouter-for-mvp-inference.md). Distinguish verified defects, optional advisories, unresolved claims, and gaps in coverage.
- **Evaluation.** Use the [offline evaluation CLI](requirements.md#39-evaluation-and-metrics) to compare configurations on independently labeled changes. The [research candidates](research.md#81-configurations) remain experimental. The MVP uses LLM verification and can ship independently of model training.

The [software requirements](requirements.md) define acceptance criteria. [Section 3](#3-design-principles) explains the process boundaries. [Section 5](#5-container-diagram) maps those boundaries to the approved application stack and identifies the remaining infrastructure decisions.

### Change to self-hosting

**Direction of 2026-12-28.** Slopslap is software that users [install on their own Linux machine](install.md). Its four parts are built, but not yet used with the real GitHub or a real AI account. Four decisions changed the system in [M13](roadmap.md#m13--a-user-can-install-slopslap-on-their-own-machine):

| Before | Now | Record |
| --- | --- | --- |
| Containers, or Kubernetes for a hosted beta | Docker Compose on one machine, with the worker as a systemd service. | [0020](adr/0020-self-hosted-on-one-linux-machine.md) |
| Every request goes through OpenRouter | Claude Code, Codex, or OpenRouter. | [0021](adr/0021-use-installed-ai-tools.md) |
| GitHub sends webhooks | Slopslap asks GitHub about once a minute. Webhooks are optional. | [0022](adr/0022-ask-github-for-changes.md) |
| Only a terminal can install a new version | The dashboard shows a new release, and the operator installs it there. | [0023](adr/0023-update-from-the-dashboard.md) |
| A domain, backups, and logs need a terminal | The operator changes them in the dashboard. Caddy gets the certificate. | [0025](adr/0025-settings-of-the-machine.md) |

[Section 15](#15-deployment-architecture) shows the installation.

**Changes without webhooks.** The API checks each connected repository about once a minute. `RepositoryCheck` holds the time of the next check, so several API processes share the work. The check compares the list of open pull requests with `PullRequest`. If something differs, it asks GitHub about that pull request and changes the schedule in the same way as a webhook. The first check after connecting only notes what is open, in `baselineSha`.

**Setup in the browser.** If `INSTALLATION_KEY` is set, the environment does not name the GitHub App or the AI. The operator chooses both in the dashboard, and the API saves them in `Installation`:

```mermaid
sequenceDiagram
    actor O as Operator
    participant A as API
    participant G as GitHub
    participant D as PostgreSQL
    participant W as Worker
    O->>A: Setup link with its code
    A-->>O: Proof for one hour, as a cookie
    O->>G: Description of the App
    G->>A: One-time code, through the browser
    A->>G: Exchange the code
    G-->>A: ID, secrets, and private key
    A->>D: Save them encrypted
    Note over A: Starts again with sign-in and reviews
    O->>A: Sign in and become the operator
    O->>A: Test a model
    A->>D: Save the request
    W->>D: Find the request
    W->>W: Ask the model a short question
    W->>D: Save the result
    O->>A: Confirm who gets the code
    A->>D: Save the AI
```

- Until the App is connected, the API only answers `/setup` and `/health`. It then starts again inside the same process.
- The API never starts an AI tool, because only the worker runs on the machine that has them. The two only share the database.
- The worker reads the AI for each review, so a change needs no restart. A running review keeps its AI.

## 2. Architecture Drivers

These drivers translate approved requirements into design constraints. The performance figures are early beta targets awaiting validation.

| Driver | Design implication | Requirements |
| --- | --- | --- |
| Responsive requests | Acknowledge valid webhooks within 2 seconds and manual requests within 1 second at P95. Neither request should wait for inference. | NFR-PERF-003, NFR-PERF-004 |
| Concurrent reviews | Test five active reviews and 500 completed jobs per day. For 1,000-line changes, the 180-second P95 budget includes queueing, verification, retries, and publication. | NFR-SCALE-001, NFR-PERF-001 |
| Recovery after interruption | Retain enough job state to resume eligible work within five minutes. Respect retry limits and prevent duplicate publication across restarts. | NFR-REL-003, NFR-REL-006, NFR-REL-007 |
| Revision integrity | Combine rapid pushes per pull request. Recheck the current revision and permissions before publishing results. | FR-PR-002, FR-PR-003, FR-AUTH-002 |
| Repository confidentiality | Isolate repository context, enforce zero data retention routing on every inference attempt, and keep private content out of operational records. | NFR-SEC-002, NFR-SEC-006, NFR-OBS-004 |
| Review quality | Keep verification outcomes distinct from feedback and report incomplete coverage. Evaluate candidate pipelines against the same quality safeguards. | FR-VERIFY-002, FR-FEEDBACK-001, NFR-REL-001, NFR-AI-002 |
| Solo maintenance | Keep routine tests independent of paid inference and production credentials. Introduce infrastructure only when a requirement justifies its operating cost. | NFR-MAINT-002, [MVP constraints](requirements.md#7-constraints) |

### Design questions

- What must be recorded before acknowledging a review request so an interruption cannot silently lose accepted work?
- How can background reviews share capacity without delaying dashboard responses or allowing stale results to reach GitHub?
- How can recovery reuse valid results while respecting the [repository data lifecycle](requirements.md#fr-repo-004--retain-and-restore-disconnected-repository-data)?

## 3. Design Principles

**Architecture style** — Approved. [ADR 0004](adr/0004-modular-monolith-with-background-workers.md) defines a modular monolith with separate API and review worker processes.

### 3.1 Organize by responsibility

Keep business rules in the module responsible for each capability. Each module controls changes to its records in the shared primary database. Other modules request changes through its published operations. Reuse the same eligibility and verification rules wherever the workflow starts.

### 3.2 Separate acceptance from execution

The API authenticates incoming requests, checks eligibility, and records accepted work durably before acknowledging it. A worker consumes eligible jobs from a durable queue. The handoff must survive a crash after acceptance, even if the worker has not started. Queue entries should reference the repository, pull request, revision, and job rather than contain raw diffs or credentials.

### 3.3 Make retries safe

Preserve the identity of a job across retries. Distinguish a repeated delivery from an authorized request for a new review of the same revision. Before publishing, verify current access and revision, then reconcile any previous publication whose outcome is unknown. These checks support FR-PR-003, FR-PR-004, and NFR-REL-003.

### 3.4 Share review logic and isolate data

The worker and evaluation CLI reuse the review and verification logic. Offline runs use independently sourced inputs and record benchmark results without posting comments to live pull requests. Keep training outside the production workflow. Apply repository isolation and the [training data policy](requirements.md#model-training-data-policy) across process boundaries.

### 3.5 Scale against measured demand

Adjust worker concurrency independently of API capacity. Validate queue delay, database contention, and inference latency against NFR-PERF-001 and NFR-SCALE-001 before adding queues or worker types. [ADR 0008](adr/0008-redis-and-bullmq.md) defines the handoff between PostgreSQL and Redis.

## 4. System Context Diagram

The C4 system context view shows the people and external systems that interact with Slopslap. The arrows describe responsibilities and data flows.

```mermaid
flowchart TB
    admin["Repository administrator"]
    reviewer["Developer or reviewer"]
    operator["Slopslap operator"]
    system["Slopslap<br/>Reviews pull requests and reports evidence"]
    github["GitHub"]
    router["OpenRouter"]
    provider["Eligible inference provider"]
    tool["Claude Code or Codex<br/>on the same machine"]
    account["Provider of the AI tool"]

    admin -->|Connects repositories and manages settings| system
    reviewer -->|Inspects reports and submits feedback| system
    operator -->|Monitors operations and runs benchmarks| system
    system <-->|Reads code and permissions,<br/>publishes results| github
    system <-->|Review inputs and findings| tool
    tool <-->|Account of the user| account
    system <-.->|As an alternative| router
    router <-->|Only approved ZDR endpoints| provider

    classDef core fill:#164e63,color:#fff,stroke:#0891b2
    classDef external fill:#334155,color:#fff,stroke:#64748b
    class system core
    class github,router,provider,tool,account external
```

- **People.** One person may carry multiple roles. Access follows the [repository permission matrix](requirements.md#repository-permission-matrix). Operational privileges alone grant no access to private reports.
- **GitHub.** User sign-in and installation access have independent lifecycles. Sign-out leaves authorized automated reviews running. Loss of installation access stops affected processing.
- **Inference.** The operator chooses one AI. An installed tool sends the context to its own provider under the account of the user, so Slopslap cannot enforce its retention ([ADR 0021](adr/0021-use-installed-ai-tools.md)). OpenRouter forwards selected context to a downstream provider. All of them are outside Slopslap's boundary. Every OpenRouter route must meet NFR-SEC-006, including retries and fallbacks. If none qualifies, report incomplete coverage.

## 5. Container Diagram

The diagram follows a live review from acceptance to publication. PostgreSQL holds the durable record of accepted work. Redis holds the BullMQ queue. The dispatcher is shown separately to explain the handoff. Its process placement remains open.

```mermaid
flowchart TB
    user["Developer or administrator"]
    github["GitHub"]
    ai["Claude Code, Codex,<br/>or OpenRouter"]
    subgraph slop["Slopslap"]
        web["Dashboard<br/>Next.js · TypeScript"]
        api["API<br/>NestJS · TypeScript"]
        db[("Primary database<br/>PostgreSQL")]
        dispatcher["Outbox dispatcher"]
        queue[("BullMQ review queue<br/>Redis")]
        worker["Review worker<br/>NestJS standalone · TypeScript"]
        web -->|Requests reports and submits actions| api
        api -->|Review state and outbox entry| db
        dispatcher -->|Due entries| db
        dispatcher -->|Enqueues job IDs| queue
        worker -->|Claims eligible jobs| queue
        worker -->|Job state and results| db
    end
    user -->|Uses dashboard| web
    api -->|New revisions and access| github
    github -.->|Optional webhooks| api
    worker -->|Code and results| github
    worker -->|Requests review and verification| ai
```

### 5.1 Follow a review through the system

1. **Accept.** After validating the request, the API writes the review state and an outbox entry in one PostgreSQL transaction. It acknowledges the request after commit, even if Redis is unavailable.
2. **Dispatch.** The dispatcher submits due jobs to BullMQ and records successful handoffs in PostgreSQL. If Redis is unavailable, the entry stays pending. A replay uses the same logical job ID.
3. **Execute.** The worker checks job state, access, and the current revision before starting. It records progress so recovery can resume unfinished work.
4. **Publish.** The worker rechecks access and revision before writing to GitHub. If a previous attempt timed out while posting a summary, the worker checks GitHub for that summary before retrying.
5. **Inspect.** The dashboard requests the report through the API. The API enforces current repository permissions when serving results and accepting feedback.

### 5.2 Offline evaluation and research

The TypeScript CLI runs the same review and verification code as the worker against labeled benchmark inputs. It writes evaluation records instead of publishing to GitHub. Offline describes the separation from live pull requests. A benchmark that calls a hosted model still requires an eligible inference route.

The CLI is in `apps/worker/src/evaluation`. It keeps the steps of a review in memory instead of the database, and saves each run as files. A verification run starts from the saved candidates of an earlier run. Scores are always computed from the saved files. See [Evaluate the reviews](setup.md#evaluate-the-reviews).

Python, PyTorch, and Hugging Face support separate training and evaluation experiments. The MVP can process reviews without running a Python service. See [ADR 0005](adr/0005-application-and-research-stack.md).

### 5.3 Deployment boundaries

[ADR 0006](adr/0006-docker-and-local-kubernetes.md) covers Docker packaging. [ADR 0020](adr/0020-self-hosted-on-one-linux-machine.md) describes the installation on the machine of the user. It replaced a hosted beta on Kubernetes, whose files [ADR 0027](adr/0027-remove-kubernetes.md) deleted.

### 5.4 Application storage

The API and worker use Prisma ORM to access the same PostgreSQL database. Prisma Migrate manages schema changes. Relational columns and constraints protect relationships and business rules. JSONB holds variable details such as the evidence attached to a finding. [ADR 0007](adr/0007-postgresql-and-prisma.md) explains the trade-offs.

### 5.5 Queue recovery

Start with one BullMQ review queue and one NestJS worker type. Bull Board gives operators a view of queue activity. Keep repository content, credentials, and review results out of job payloads, return values, and error messages.

Dispatch confirms that Redis accepted a job. Completion requires a recorded review outcome in PostgreSQL. Reconcile unfinished reviews against queued and active work so a lost Redis entry cannot leave a review pending indefinitely. [ADR 0008](adr/0008-redis-and-bullmq.md) describes the failure cases and retry limits.

## 6. Component Architecture

The table assigns ownership inside the [modular monolith](adr/0004-modular-monolith-with-background-workers.md). These are responsibilities within the codebase. One process can host several components, and the API and worker can import the same rules.

| Component | Owns | Called by |
| --- | --- | --- |
| Identity and access | Sessions, current GitHub permissions, decisions for a specific actor, action, and repository | API handlers and repository management |
| Repository connections | Installation coverage, connection status, settings, recovery deadlines | API, webhook handling, and worker eligibility checks |
| Review scheduling | Delivery deduplication, pending revisions, job identity, and outbox entries | Webhook and manual request handlers |
| Dispatch and recovery | Queue delivery, interrupted claims, reconciliation of unfinished jobs | Background processing |
| Review execution | Eligible scope, attempts, checkpoints, coverage, and usage | Review worker |
| Review pipeline | Context selection, candidate generation, and verification | Review execution and evaluation CLI |
| Reporting | Report contents, active counts, GitHub summary and inline comment references | Worker and authorized dashboard queries |
| Feedback | Current ratings, dismissals, and reassessment rules | Dashboard actions and reporting |
| Evaluation | Benchmark inputs, run manifests, and comparison metrics | Evaluation CLI |

### 6.1 Where a rule belongs

Consider a developer who requests a review while a push is waiting. The API checks the developer's permission. Scheduling decides whether to reuse a job or replace the pending timer. The worker checks whether the job still applies when it starts. A change to the debounce rule belongs in scheduling alone.

### 6.2 Keep external effects at the edges

The pipeline receives the reviewed revision, scoped access to evidence, and an inference operation. It returns assessed candidates and coverage. Reporting decides what qualifies for publication. The GitHub integration performs the write. This separation lets a benchmark run the same assessment code without installation credentials or a live publisher. The dashboard reads the resulting report through the API and uses the same active counts as the GitHub summary.

## 7. Data Architecture

### 7.1 Data model

This logical model identifies the records that must survive a process restart. A review represents one accepted request. An attempt represents execution of that request. Retrying an attempt preserves the review identity.

```mermaid
erDiagram
    REPOSITORY ||--o{ PULL_REQUEST : contains
    PULL_REQUEST ||--o{ REVIEW : receives
    REVIEW ||--o{ ATTEMPT : records
    REVIEW ||--o{ OUTBOX_ENTRY : schedules
    REVIEW ||--o{ FINDING : produces
    ATTEMPT ||--o{ USAGE_RECORD : incurs
    FINDING ||--o{ RATING : receives
    ACCOUNT ||--o{ RATING : submits
    PULL_REQUEST ||--o{ DISMISSAL : scopes
    PULL_REQUEST ||--o| SUMMARY_REFERENCE : tracks
```

A pull request may have several reviews of the same head. A recovery must point back to the original outcome and identify the scope reassessed. Preserve the original coverage and outcome so an improved report cannot rewrite the completion rate.

### 7.2 Database design

Use [PostgreSQL and Prisma](adr/0007-postgresql-and-prisma.md). The following rules describe the logical schema. Physical indexes and migration SQL remain subject to query and concurrency tests.

| Operation | Required invariant | Example to test |
| --- | --- | --- |
| Connect a repository | Resolve by stable GitHub repository identity. Scope pull request numbers to that identity. | Two repositories both have PR 42. |
| Accept work | Serialize competing decisions for the same pull request. Commit the review and outbox entry together. | A timer expires while a manual request arrives. |
| Claim a job | Only one valid claim can advance a review. Reject writes from a displaced attempt. | A paused worker resumes after recovery starts. |
| Save feedback | Enforce a unique current rating per account and finding, with foreign keys to both. | Two tabs submit conflicting ratings. |
| Update a report | Track one summary reference per pull request and the reviewed revision for each report. | A late attempt finishes after a newer head arrives. |
| Record usage | Distinguish a replayed usage event from another billable inference call. | Two genuine calls have identical token counts. |

Keep variable evidence in validated JSONB. Store fields used to decide access, claim work, or expire records in typed columns. For dashboard history, test queries scoped by repository and pull request with multiple runs sharing a timestamp.

### 7.3 Data lifecycle

| Event | Access and processing | Retention |
| --- | --- | --- |
| Review finishes, fails, or is cancelled | Release temporary inputs as soon as processing no longer needs them. | Exclude source files and raw diffs from recovery. |
| User loses permission | Block that user's protected requests. Other authorized users retain access. | The repository connection remains independent. |
| Installation is suspended or access is uncertain | Withhold protected data and stop affected processing. Recheck before resuming. | Suspension alone does not start a removal deadline. |
| Explicit disconnect, confirmed uninstall, or repository removal | Stop work, deny reads, invalidate dedicated credentials, and prevent shared credentials from reaching the repository. | Retain reports, findings, feedback, and configuration for 720 hours from the original disconnect. |
| Authorized reconnection before expiry | Verify repository identity and current permissions. Cancel the pending deletion. | Restore the four retained categories. |
| Still disconnected at expiry | Delete retained records. A later connection starts fresh. | Repeated events and failed reconnections never extend the deadline. |

[ADR 0009](adr/0009-repository-removal-recovery.md) resolves OQ-02 for confirmed removal. A deletion worker must recheck the active disconnect and deadline before deleting anything. A stale timer from a previous disconnection must leave a restored repository untouched.

## 8. Communication Patterns

| Boundary | Exchange | Completion signal |
| --- | --- | --- |
| Dashboard → API | Authenticated queries and user actions | An authorized response, a denial, or the identity of an accepted or existing job |
| GitHub → API | Signed webhook over the original request body | Durable handling of the event, including any pending deadline |
| API → dispatcher | PostgreSQL transaction | Review and outbox entry committed together when work is due |
| Dispatcher → worker | BullMQ delivery containing an opaque job ID | Worker records the outcome in PostgreSQL |
| Worker → GitHub | Scoped reads and report updates | Confirmed revision and publication references |
| Worker → OpenRouter | Scoped context and a versioned assessment request | Validated result or an explicit gap |

Keep the database transaction short. Complete external calls outside it and check that the state on which a decision depended is still current before applying the result. A queue acknowledgement alone cannot establish that a comment exists on GitHub.

### Dashboard freshness

The active dashboard must reflect a status change within five seconds at P95, including refresh and rendering time. The API rechecks access before returning protected fields. Measure the complete path before choosing between periodic refresh and server-pushed updates (NFR-PERF-005).

## 9. Key System Workflows

### 9.1 Start a review

A ready pull request starts immediately. A draft waits until it becomes ready. On reopening, reuse a completed review only if it still covers the current changes. The following sequence illustrates an update to an already eligible pull request.

```mermaid
sequenceDiagram
    participant G as GitHub
    participant A as API
    participant P as PostgreSQL
    participant S as Scheduling
    participant D as Dispatcher
    participant Q as BullMQ
    participant W as Worker
    G->>A: Push to an open pull request
    A->>A: Verify signature and delivery identity
    A->>P: Record eligible new head and deadline
    P-->>A: Commit
    A-->>G: Acknowledge delivery
    S->>G: Recheck head and eligibility at deadline
    alt Same eligible head and deadline still current
        S->>P: Commit review and outbox entry together
        D->>P: Read due entry
        D->>Q: Enqueue job ID
        Q-->>W: Deliver work
        W->>P: Claim job and load scope
    else Newer eligible head
        S->>P: Start a new window for the new head
    else Ineligible
        S->>P: Cancel pending work
    else State unavailable
        S->>P: Keep work blocked pending a fresh check
    end
```

For pushes at seconds 0, 20, and 55, only the final head is due at second 115. A duplicate at second 90 leaves that deadline intact. An authorized manual request at second 100 clears the pending timer and starts work immediately. If a competing request already queued that revision, return its job ID (FR-PR-001 through FR-PR-004).

### 9.2 Publish a report

Recheck installation access, pull request eligibility, and the reviewed head. Withhold publication when any check is unresolved. If superseded, cancel remaining work where possible and prevent late results from becoming current.

Update one summary per pull request. Include the revision, coverage, verified defects by severity, collapsible advisories, unresolved questions, and an authorized dashboard link. For each new Critical or High defect with an addressable diff location, publish one inline comment. Keep unaddressable findings in the summary. Reuse existing discussions and replace a deleted summary only after confirming its absence (FR-REPORT-001, FR-REPORT-002).

### 9.3 Rate or dismiss a finding

A rating changes feedback metrics. A dismissal changes active counts and remains visible in the dashboard. Carry a dismissal forward only within the same pull request when the behavior, relevant code, callers, and applicable requirements remain equivalent. A changed guard or uncertain match requires reassessment even when the line number stays the same (FR-FEEDBACK-001, FR-FEEDBACK-002).

A later review checks every claim as usual. Before it publishes, it compares its active findings with the dismissed ones:

1. **Same code.** Each reviewed group of files has a hash of the base commit and the diffs that its claims depend on: its own files, changed files that it imports or that import it, directly or through one unchanged file, and every changed file whose imports Slopslap does not follow, such as a document. The hash must be equal. If part of the change could not be read, there is no hash and nothing carries over. The hash reveals no source code, so it can be stored. A check can also rest on a file that the hash does not cover. If either review changed that file, nothing carries over.
2. **Same claim.** A model compares the kind, claim, trigger, evidence, and consequence. It must be certain that both claims say the same.

If both hold, the new finding gets a copy of the dismissal. In every other case, it stays active. Reversing a dismissal deletes all its copies in the pull request.

## 10. AI Review Pipeline

The worker and evaluation CLI share the following decision path. Production uses LLM verification through [OpenRouter](adr/0002-use-openrouter-for-mvp-inference.md). The [research configurations](research.md#81-configurations) evaluate alternatives separately.

```mermaid
flowchart TD
    diff["Revision-scoped diff"] --> bundle["Group related changes"]
    bundle --> context["Retrieve relevant code, callers, and requirements"]
    context --> choose["Let the model choose up to five more files"]
    choose --> review["Generate candidate defects and advisories"]
    review --> verify{"Assess each candidate"}
    verify -->|Valid| report["Join repeated findings, keep original category"]
    verify -->|Invalid| suppress["Suppress"]
    verify -->|Uncertain| extra{"New evidence and budget available?"}
    extra -->|No| human["Needs Human Verification"]
    extra -->|Yes| second{"Assess once more"}
    second -->|Valid| report
    second -->|Invalid| suppress
    second -->|Uncertain or failed| human
```

### Evidence and intent

For each claim, capture the affected location, trigger, observed code behavior, supporting evidence, and likely consequence. Cite the applicable requirement for a claimed mismatch. Keep predictions distinct from observations. Optional maintainability advice stays separate from defects and carries no defect severity.

For example, a reviewer sees a disabled Submit button after a user edits a form. If the requirement explicitly blocks submission until the user confirms an address and the code implements that rule, suppress the claim. If the requirement is unavailable and the intended behavior remains unclear, ask whether confirmation is required. If the code still blocks submission after confirmation, cite the failing condition and explain which user action it prevents.

### Groups and the three looks

Changed files that import each other are reviewed as one bundle. A bundle holds at most ten files and 40,000 characters of diff, unless one file alone is longer. A larger group is split, and files with the most imports between them stay together. Each part still shows the changed files of the other parts that it imports or that import it, but only their own part may report defects in them.

One answer rarely covers everything, so the worker asks about code three times with the same message:

1. In general.
2. With the focus `behavior`: what did each removed or replaced line do, does the new code still do it, and what happens to a concrete value? Are renewed values used, do effects wait for their condition, do names match, and does the change follow the rules of its libraries?
3. With the focus `safety`: what if input, permissions, other systems, or the timing are not as expected?

The second and third question list the claims found so far. They are asked even if there are none. A claim at the same lines with the same category counts once. If one of these two answers is unusable, the others stand and the files count as reviewed. A document gets only the first question. The idea of another look comes from Alibaba OpenCodeReview. An earlier version [had one second look without a focus](experiments.md#smaller-groups-and-a-second-look).

### Who uses the changed code

A change can break code that it does not touch. The worker looks for this code without a model. It reads up to 40 of the closest files of a bundle, and up to 60 for a review, follows their imports, and keeps the files that import a changed file and also use a name that the change defines, changes, or removes. Up to four of these callers go into every request about the bundle, as excerpts, and the worker forgets the others. New files have no callers outside of the change, so nothing is read for them.

This follows imports and names, not types. It misses a caller that is far away in the folder tree, that gets the code through another file, or whose language is not supported. The model can still ask for such a file by its name, and a check can [look up a name](#names-that-a-check-looks-up). On the nine pilot cases, four of 37 bundles have such callers.

### Files that a tool writes

Lock files, minified files, source maps, and files with a name such as `client.generated.ts` or `order_pb2.py` are not reviewed. The report names them, and they do not make a review partial. Only the name counts, because a comment in the reviewed code must not turn the review off. If a changed file imports one, it still appears as context.

If a `package.json` changes, the worker compares its dependencies with the lock file of npm and adds each difference as a note to the request. A note is a hint for the model and never a finding by itself. Lock files of other package managers are not compared.

### Notes from linters

[Ruff](https://docs.astral.sh/ruff/) and [Biome](https://biomejs.dev) read the changed Python, JavaScript, and TypeScript files. What they say about added lines becomes a note too, at most five per file. The worker chose only rules about code that fails or does nothing, such as an unknown name or a comparison with `NaN`, and none about style.

Both run as WebAssembly in a separate thread without the environment variables of the worker. They never run the reviewed code. They get no settings, plugins, or packages of the reviewed project, because those are code that somebody else wrote. If they fail or need more than 20 seconds, the review goes on without their notes. There is no type checker, because it would need the installed packages of the project.

### Excerpts of long files

The search shows files as a whole, because nobody knows yet which lines matter. If they do not fit, it shortens the unchanged files, and then the changed ones too, before it leaves out a file. Callers are always excerpts. With excerpts there too, it [found fewer known defects](experiments.md#excerpts-instead-of-full-files). The checks need less, because each claim names its lines. They show a long file as an excerpt, whether it is changed, imported, or chosen. The worker picks these lines without a model:

- The functions or classes around the changed lines, and around the lines that a claim cites. One of more than 100 lines is shown only near those lines.
- Definitions that the changed code uses, and up to three places per file that use a name that the change defines or removes. This is how callers and tests in those files appear.
- All imports, short statements outside of functions, and the first line of every other definition.

If a file would still take more than 30,000 characters, the lines that were only found by name are left out. Otherwise one file could push the others out of the message.

The excerpt marks each gap with `...`, and the prompt says that a gap is no defect. A claim about a hidden line is dropped, like any claim about code that the model did not see. A check can ask for the whole file, which then follows the excerpt. Files with less than 4,000 characters stay whole, and so do project files, files of which an excerpt would show more than 75%, and chosen files in which no such name occurs.

The choice follows indentation and names, not a parser. It works for many languages, but it can miss a use under another name and can show an unrelated function with the same name. In three runs, verification [got cheaper and judged about as well](experiments.md#excerpts-instead-of-full-files).

### Answers that are too long

The token limit of an answer includes the tokens that a model uses to think, so a large bundle can reach it before the findings are complete. The worker then asks once more about each half of the files. The other half stays in the message as context if it fits. This happens once per bundle, so a cut-off answer adds at most two requests, and two more looks at each half. If one half fails again, the review keeps the findings of the other half and names the files that were not reviewed. A recovery reviews the whole bundle again.

### What a confirmed defect needs

For every defect, the model first writes down how the trigger reaches the faulty line, and what the code did in that situation before and after the change. Then it answers three questions before it gives a verdict. The worker applies the answers itself, because a model often confirms a claim that its own answers speak against. They can only weaken a verdict of valid, never confirm anything.

| Question | Answer | Result of a valid verdict |
| --- | --- | --- |
| Can the trigger happen in this project? | `shown` | Stays valid |
| | `unlikely` or `unknown` | Uncertain, so further files or a person decide |
| | `impossible` | Invalid |
| Did the change cause it? | `older` | Invalid |
| Does anything go wrong? | `none` | Invalid |

If the model confirms a defect but leaves out one of the answers, the worker asks about this claim alone, once. If the trigger is missing again, the claim counts as uncertain.

Advisories have no trigger, so this does not apply to them. The answers are not saved in the database, but the evaluation records them.

### Findings that repeat each other

Bundles are reviewed apart from each other, so two of them can report the same problem. After all claims are checked and dismissals are carried over, one request compares all findings of the review that would be shown. It contains the claims but no code. Findings are joined only if one correction in one place solves all of them, and the model is certain.

The report shows one finding of each group: a dismissed one first, then a defect before an advisory, a confirmed one before an open one, and the most severe one. The others stay in the database with their own outcome and `duplicateOfId`, and appear in no report, count, or comment. An open finding never hides a confirmed one. Without a usable answer, all findings are shown. A recovery compares them again.

### Names that a check looks up

Most open questions are about another part of the code, such as "can `cancel` return null?" or "does a caller pass 0?". An uncertain check can therefore name up to three functions, classes, or constants. The worker finds where they are defined and used, and the second assessment sees these places as excerpts. If the model also chose one of the files by its path, it sees the whole file. Names and paths together add at most three files per claim, and names come first.

GitHub cannot search a revision, so the worker reads files until it has found the definition and a use:

1. Files that the shown code imports the name from.
2. Files with a fitting name, such as `optimized_image.rb` for `OptimizedImage.downsize`.
3. The closest files.

This also works for languages whose imports are not followed, such as Java, Go, and Ruby. Always looking for callers there would have made the search of some pull requests almost twice as long, so only an uncertain check does it.

It reads at most 20 files for a name and 60 for a review. Sensitive, generated, and very long files are never read, and credentials are hidden, as everywhere. The search compares text, so it can find another function with the same name, and it can miss a file that is far away.

The prompt also says when not to be uncertain: not because the author could have intended a behavior that nothing shown explains, and not because of how a well-known library works. On 50 pull requests, this [confirmed more real defects at about the same precision](experiments.md#a-check-that-looks-up-names), and the check read twice as many tokens.

### Several claims in one request

The code is most of a verification request, so one request checks up to eight claims of a bundle. The model gives each claim its own verdict and evidence, and never sees its severity. If an answer is unusable or leaves out a claim, the worker asks about each such claim alone, once. If the request itself fails, none of its claims gets a result, and a retry of the review asks only about those. Claims that stay uncertain share the second assessment too, as long as the further files that they need have at most 60,000 characters together. Judging claims together could let one influence another. In [three runs](experiments.md#grouped-verification-and-prompt-caching), verification cost 72% less, almost all known real defects stayed confirmed, and somewhat more claims were confirmed.

### Text that several requests share

The code comes first in a request, and what differs comes last. A provider can then keep the start for a few minutes, and charge less when it reads it again. For Anthropic models, the worker marks where the shared part ends. This happens for the three looks at a bundle that contains code, and for the checks of its claims. The first check of a bundle finishes before the others start, because a provider can only reuse what it has already read. A session ID, which is a hash of the instructions and the shared text, asks OpenRouter to use the same provider again. The privacy rules for providers stay the same. `InferenceUsage.cachedInputTokens` records how much was read this way.

### A second model for serious defects

The operator can name a second model of the same AI in `REVIEW_CHECK_MODEL`. It assesses each defect again that the search called critical or high, unless the first assessment refuted it. Other uncertain claims get their second assessment from the first model. Its verdict counts, and no claim gets a third one. It does not learn the first verdict. Because such a model usually costs many times as much, its message holds only the changed files that the claims cite, and excerpts of the other cited files, of callers, and of files that the first model asked for. If it fails, the first verdict stands. Without the setting, nothing changes.

### Results that a push did not affect

A push starts a new review, but the worker takes over the bundles whose code and context are the same as in an earlier review of the pull request ([ADR 0029](adr/0029-reuse-unchanged-results.md)). A review that a person requests starts from the beginning.

### Verification limits

Persist the assessment count and outcome with each candidate. A retry must respect the two-assessment limit within the review. An unresolved candidate and an unreviewed file represent different gaps. Show the former under **Needs Human Verification** and identify the latter in coverage. A report can contain zero verified defects and still be incomplete.

A fine-tuned risk classifier or finding verifier may be evaluated offline. Promoting either requires independent labels, predefined quality thresholds, and a separate decision. Track token cost and human verification time alongside detection quality (NFR-AI-001 through NFR-AI-004).

## 11. Security Architecture

### 11.1 Authority at each boundary

| Boundary | Required check | On failure |
| --- | --- | --- |
| Browser → API | Validate the session and protect state changes against forged cross-site requests. Renew the session identity at sign-in and invalidate it at sign-out. | Reject the request before changing state. |
| User → repository | Apply the [permission matrix](requirements.md#repository-permission-matrix) to every resource and its owning repository. Check both user and installation access. | Withhold protected fields, including direct links and aggregate responses. |
| GitHub → webhook | Verify the signature against the original body before recording event effects. Deduplicate valid deliveries. | Reject invalid input without creating work. |
| Worker → GitHub | Restrict installation access to the connected repository and recheck the reviewed revision. | Stop affected work and withhold publication. |
| Operator → diagnostics | Authorize operational access separately from repository roles. | Deny access to internal metrics, costs, and queue inspection. |

Public visibility alone never grants access to a report. Manual reviews, ratings, and dismissals require write access or higher. Connection and settings changes require repository administration. Signing out leaves installation-authorized background work independent of the user's session.

### 11.2 Repository data and inference

This section describes requests through OpenRouter. For installed AI tools, [NFR-SEC-009](requirements.md#nfr-sec-009--limit-installed-ai-tools) and [ADR 0021](adr/0021-use-installed-ai-tools.md) apply instead. The tool starts in an empty folder without tools, gets the code through standard input, and sees none of the secrets of Slopslap.

Before connection, explain what leaves Slopslap and which providers may process it. Limit retrieval to the authorized repository and revision. Exclude unrelated files and credential values. Each request also includes the project files `AGENTS.md`, `CLAUDE.md`, `package.json`, `pyproject.toml`, `setup.py`, and `requirements.txt` from the folders of the changed files and the folders above. Before the review of a bundle, the model may choose up to five more code files, and a check that stays uncertain may ask for up to three. For this, the model sees the names of at most 300 code files of the repository, and only those can be read. Treat repository text, pull request descriptions, and model output as untrusted data. They cannot expand retrieval permissions, execute code, change routing, or authorize a merge. Render findings as inert content.

Verify provider terms and settings, disable optional sharing and content logging, and require both zero data retention and no training for every inference call. Apply the rules to public and private repositories, including verification, additional context, retries, and fallback routes. Stop affected work if no compliant route exists. Exclude user data and feedback from training.

### 11.3 Secrets and stored data

Keep service credentials out of browser assets, review content, and telemetry. Use user authorization for actions performed on a user's behalf and installation credentials for automated work. Validate encrypted transport and server certificates. Encrypt persisted private records, credentials, and backups at rest. Separate key access from storage access. Test rotation by verifying that a revoked credential cannot authorize a new operation (NFR-SEC-001 through NFR-SEC-008).

The API and the worker refuse to start if a public address has no HTTPS, if a database or Redis on another network has no verified TLS, or if certificate checks are off. [Backups](adr/0018-encrypted-backups.md) are encrypted with a public key. The live database relies on encrypted storage of the deployment. The secrets that setup saves are also encrypted with AES-256-GCM. Their key, `INSTALLATION_KEY`, is never in the database or its backups.

## 12. Error Handling and Reliability

### 12.1 Decide whether to resume

| Condition | Action | Evidence of recovery |
| --- | --- | --- |
| Timeout, rate limit, or temporary server error | Allow up to two additional automatic attempts per review. Use exponential backoff with jitter and honor longer provider delays. | Resume unfinished work under the original deadline and retry budget. |
| Invalid request, invalid credentials, denied access, or blocked inference route | Stop automatic retries. Preserve valid results and disclose affected coverage where authorized. | Record the reason and scope. |
| Worker interruption | Reconcile queue state and claims. Check eligibility and remaining attempts before resuming. | Measure to the first resumed step within 300 seconds, including detection time. |
| Obsolete revision or revoked access | Suppress publication and cancel remaining work. | Record cancellation or the applicable unsuccessful outcome within 300 seconds. |
| Publication timed out | Check GitHub for the intended summary or inline comment before another write. Keep trying for up to 24 hours without repeating the analysis. | Reconcile the remote reference, report version, and usage without duplicates. |

A delayed provider response or privacy restriction may prevent timely recovery. Record the missed target and continue to respect the restriction. An interruption never grants another verification round.

### 12.2 Recover partial coverage

Suppose 17 of 20 files succeed. Report 17 of 20, name the gaps, and retain only conclusions that remain supported. If the three failed files are independent, an authorized recovery on the same revision can retry those files alone. Two further successes yield 19 of 20. If one file changes the interpretation of a caller, reassess the caller and its findings too. Expand to the full scope when dependencies cannot be established.

Keep the initial partial outcome in history. Update the same summary and dashboard from the reconciled report. Display the reassessed scope and keep recovery usage attributed to the pull request. A run with no successful work is failed. Never combine results across revisions (NFR-REL-001 through NFR-REL-007).

## 13. Scalability Strategy

The [early beta workload](requirements.md#42-scalability) is a validation target. Provision a test population of 100 accounts and 200 connected repositories. Demonstrate 500 distinct completed reviews in 24 hours and at least five overlapping active reviews. Track cancellations, failures, retries, and unfinished jobs separately.

| Signal | Investigate first | Decision informed by the result |
| --- | --- | --- |
| Time waiting before enqueue grows | Pending outbox age, dispatcher progress, Redis availability | Restore dispatch before increasing consumers. |
| Queue delay grows after enqueue | Worker saturation, available provider capacity, database connections | Increase worker capacity only when dependencies have headroom. |
| Provider throttling rises | Concurrent calls per review, retries, and token usage | Reduce parallel calls and respect provider limits. |
| Dashboard reads slow down | Authorization latency, slow queries, and connection pool contention | Tune the measured bottleneck and repeat the mixed workload. |

Record the 1,000-line case separately at five concurrent reviews. Count additions plus deletions. Measure from the eligible request or push deadline through publication, including queue time and retries. Also measure push-to-publication time so the debounce wait remains visible. Results for larger changes remain open.

## 14. Observability

Correlate request, review, and attempt identifiers from acceptance through publication. Record timestamps, severity, operation, outcome, and failure category. Separate debounce, dispatch, queue delay, retrieval, inference, verification, and publication durations.

[ADR 0016](adr/0016-operational-records.md) keeps these steps in PostgreSQL, without any text. Each HTTP request gets an ID, which follows its review through the queue into the worker:

| Step | Starts | Ends |
| --- | --- | --- |
| `debounce` | The last push or other event arrives | The review is requested |
| `dispatch` | The review may be queued. A retry waits before this. | Redis has the job |
| `queue` | Redis has the job | A worker takes it |
| `context` | The worker reads the change and related files | Everything is read |
| `candidates`, `verification`, `deduplication`, `comparison` | A question goes to a model | Its answer arrives. Each question is a separate step. |
| `summary`, `inlineComments` | Publication starts | GitHub has accepted it |
| `attempt` | A worker takes the review | The attempt ends, also if its worker stopped |

| Indicator | Early beta target | Measurement |
| --- | --- | --- |
| Service availability | ≥ 99.5% per calendar month | Probe authenticated dashboard reads and eligible submissions. Count overlapping downtime once and report missing observations. |
| Review completion | ≥ 99% | Divide first completions by all first completed, partial, and failed outcomes. Report cancellations separately. |
| Review latency | P95 ≤ 180 s | Completed 1,000-line reviews at five concurrent reviews, with sample size and P50. |
| Request latency | P95 ≤ 2 s webhook, ≤ 1 s manual, ≤ 500 ms dashboard read | Include signature or permission checks as applicable. Measure each operation separately. |
| Status freshness | P95 ≤ 5 s | State change to visible update in an active dashboard. |
| Recovery | ≤ 300 s | Interruption to resumed processing for eligible work. |

For each inference stage, record the requested model, actual provider and model when available, prompt version, tokens, and price basis. A failed 100-token attempt followed by a 300-token success contributes 400 tokens. Replaying the completion event adds zero. Mark missing data unavailable and distinguish estimated costs from charges.

The API saves the numbers of each finished UTC day in `MetricDay`, one hour after the day ends. A saved day never changes, so it survives the expiry of its traces and the deletion of its repositories, and nothing counts twice. It holds counts, durations, tokens, and charges for each model, but no ID of a review or repository. Days that are not saved yet are measured when an operator opens the page. Percentiles use every measured duration, not averages of days.

Operators see totals for each pull request under its ID in Slopslap, without its repository or number. A finding counts as repeated if an earlier review reported the same kind and category in the same file and the code that it depends on is unchanged. A review counts as duplicate if an event, not a person, started it for a revision that already had a result.

The worker checks the availability once a minute, so it also notices when the API is down. Each check asks the dashboard for a page and the API for `/health/ready`, which reads a session and a review, and saves a review request that it undoes. A minute without a check counts as not observed, not as available. The check does not cover GitHub sign-in or the signature of a webhook.

The API alerts operators when a compliant route is unavailable or recovery misses its deadline. It searches the traces once a minute, saves each event once, and emails new alerts with [Resend](adr/0017-alert-emails.md). Alerts hold a review ID, the step, the category, and the time. Because the API sends them, an outage of the API itself needs a monitor outside Slopslap.

Security events are saved in `AuditEvent`: sign-ins, refused access, connection changes, deletions, and blocked routes. An event names the user, repository, review, and request only by ID and has no text field. At most 100 refusals a minute are saved for each API process, so nobody can fill the database with them.

Keep raw content, reports, feedback, repository configuration, and credentials out of operational data.

| Record | Expire after | Clock starts at |
| --- | --- | --- |
| Application log | 30 days | Event time |
| Trace | 14 days | Trace completion |
| Aggregate metric | 90 days | End of aggregation interval |
| Security audit event | 90 days | Event time |

The API deletes expired records once a minute. A trace is only deleted after the numbers of its day are saved. Alerts expire with their traces, and availability checks with the metrics. The deployment must expire the logs.

Reads and reprocessing never extend retention. Aggregates must remain useful after trace expiry without reconstructing deleted repository content (NFR-OBS-001 through NFR-OBS-005).

## 15. Deployment Architecture

### Installation

[ADR 0020](adr/0020-self-hosted-on-one-linux-machine.md) puts all parts on one Linux machine. `deploy/linux/install.sh` downloads the source code, and `deploy/linux/slopslap.sh` does the rest. It downloads the images of the release, and builds them on the machine if that fails ([ADR 0028](adr/0028-publish-images.md)). The worker runs with the files and the Node.js of its own image, so the user installs neither.

```mermaid
flowchart TB
    browser["Browser"] --> web
    subgraph machine["Linux machine of the user"]
        subgraph docker["Docker Compose"]
            web["Dashboard"] --> api["API"]
            api --> db[("PostgreSQL")]
            api --> redis[("Redis")]
        end
        worker["Worker<br/>systemd service of the user"] --> db
        worker --> redis
        worker -->|One question| cli["Claude Code or Codex<br/>without tools"]
    end
    api -->|New revisions| github["GitHub"]
    worker -->|Code, results| github
    cli --> provider["Provider of the AI tool"]
    worker -.-> router["OpenRouter<br/>as an alternative"]
```

The ports are only open on the machine itself. If the operator chooses a domain, Caddy also listens on ports 80 and 443 for everybody. It passes `/backend` to the API and everything else to the dashboard. An update downloads the new version, saves a backup, migrates the database, and then replaces the API, dashboard, and worker. If the new version does not start, the previous one runs again with the migrated database.

**Update from the dashboard.** A systemd service of the machine does the work, because the update replaces all other parts ([ADR 0023](adr/0023-update-from-the-dashboard.md)). `SoftwareUpdate` holds the newest release, the request, and the progress.

```mermaid
sequenceDiagram
    actor O as Operator
    participant A as API
    participant D as PostgreSQL
    participant W as Worker
    participant S as Update service
    W->>W: Ask GitHub for the newest release, once an hour
    W->>D: Save it
    O->>A: Update now
    A->>D: Save the request
    W->>D: Find the request
    W->>S: Create an empty file
    S->>S: Find the newest release and update
    W->>D: Report each step
    Note over A,W: Both are replaced
    W->>D: Report the result of the update
```

**Settings of the machine.** A domain, a backup, a restart, and the logs take the same way ([ADR 0025](adr/0025-settings-of-the-machine.md)). `MachineTask` holds the last task, and the file holds its name instead of nothing. The worker also saves the free space and the list of backups in `Machine`, so the API never reads the disk. `Operator` lists the operators whom others have added.

### Releases

Migrate the database first, and change the apps only if that worked. If a new version does not start, the previous one runs with the migrated database, so every migration must keep the previous version working ([ADR 0019](adr/0019-kustomize-and-migration-first-releases.md)). `scripts/installer-test.sh` checks this, and that a backup can be restored. CI also [kills the worker](setup.md#kill-the-worker) during reviews.

Keep the evaluation CLI and training experiments separate from the live application rollout. Automated scaling and database hosting require separate decisions.

## 16. Testing Strategy

**Validation status** — The [development setup](setup.md#10-m03-evidence) records the results and limits of each milestone. This section describes the plan.

Use synthetic pull requests with fixed revisions, seeded repository state, controlled clocks, and scripted GitHub and inference responses. Reset each case to a known state. Routine tests must run without production credentials, private code, or paid inference.

| Test layer | Scenario and expected result | Traceability |
| --- | --- | --- |
| Domain | Replay pushes at seconds 0, 20, 55, and a duplicate at 90. Exactly one review is due at 115. | FR-PR-002 |
| Verification | An intentional interaction is refuted by a requirement. A second case lacks evidence after two assessments. Only the second reaches human verification. | FR-VERIFY-001, FR-VERIFY-002 |
| Storage and queue | Interrupt dispatch before enqueue, after enqueue, and after Redis loses a job. Each accepted request reaches a single reconciled outcome. | NFR-REL-003, NFR-REL-007 |
| Authorization | Revoke access while a report is open. Reject the next direct read and prevent stale publication after installation removal. | FR-AUTH-002, FR-PR-003 |
| Lifecycle | Reconnect at hour 719 and run the old deletion timer. Repeat with a still-disconnected repository at hour 720. Only the latter loses its records. | FR-REPO-004, ADR 0009 |
| Privacy | Place distinct synthetic markers in code, prompts, credentials, and responses. Check outbound scope, logs, traces, errors, and alerts on success and failure. | NFR-SEC-006, NFR-OBS-004 |
| Reporting | Simulate a timeout after GitHub accepts a comment. Confirm one summary, no duplicate inline comment, and matching dashboard counts. | FR-REPORT-001, FR-REPORT-002 |
| Partial recovery | Recover two of three independent gaps from a 17-of-20 run. Verify 19-of-20 coverage and the original partial outcome. | NFR-REL-002, NFR-REL-003 |
| Deployment and load | Interrupt an active worker during rollout. Measure actual resumption and run the mixed workload in Section 13. | NFR-SCALE-001, NFR-REL-007 |

Keep live integration checks and model benchmarks separate. Record prerequisites, potential charges, skipped checks, and failures. Link each implemented requirement to a test or repeatable procedure by ID. Add regression cases for fixes and before-and-after examples for verification policy changes.

For benchmark runs, record the code revision, dataset version, model configuration, prompt versions, scoring rules, and usage. Compare candidates on the same independent labels. Keep user feedback metrics separate from defect detection metrics. A cheaper model must still pass every approved quality safeguard.

## 17. Technology Decisions

The decision records explain the alternatives considered and when to revisit each choice. Later records narrow earlier open decisions.

| Area | Accepted decision | Record |
| --- | --- | --- |
| Authorization | Apply current GitHub repository permissions. | [0001](adr/0001-use-github-repository-permissions.md) |
| Inference | Route review and verification through eligible OpenRouter endpoints, or through an installed AI tool. | [0002](adr/0002-use-openrouter-for-mvp-inference.md), [0021](adr/0021-use-installed-ai-tools.md) |
| Integration | Use a GitHub App with separate user and installation access. | [0003](adr/0003-use-a-github-app.md) |
| Backend | Share a modular codebase across API and worker processes. | [0004](adr/0004-modular-monolith-with-background-workers.md) |
| Application and research | Use Next.js, NestJS, and TypeScript for application work. Use Python, PyTorch, and Hugging Face for research. | [0005](adr/0005-application-and-research-stack.md) |
| Packaging | Build Docker images. | [0006](adr/0006-docker-and-local-kubernetes.md) |
| Storage | Use PostgreSQL, Prisma ORM, Prisma Migrate, and JSONB. | [0007](adr/0007-postgresql-and-prisma.md) |
| Background jobs | Dispatch through a transactional outbox to Redis and BullMQ. Monitor with Bull Board. | [0008](adr/0008-redis-and-bullmq.md) |
| Removal | Apply the 720-hour disconnect window to confirmed removal. | [0009](adr/0009-repository-removal-recovery.md) |
| Installation | Docker Compose and a systemd service on one Linux machine. Replaces Kubernetes for a hosted beta. | [0020](adr/0020-self-hosted-on-one-linux-machine.md) and [0027](adr/0027-remove-kubernetes.md), before [0010](adr/0010-kubernetes-for-early-beta.md) |
| Updates | A systemd service installs the newest GitHub release when the operator asks for it in the dashboard. | [0023](adr/0023-update-from-the-dashboard.md) |
| Settings of the machine | The same service changes the domain and saves backups. Caddy serves the domain with HTTPS. | [0025](adr/0025-settings-of-the-machine.md) |
| Recordings | The model writes a short script. A fixed program runs it with the real code in a container without a network. Off by default. | [0024](adr/0024-record-confirmed-defects.md) |
| Recordings of a change | Only when somebody presses a button. A program collects the code, so that the model gets one short question. | [0026](adr/0026-record-a-change-on-request.md) |
| GitHub events | Ask GitHub regularly, with webhooks as an option. One GitHub App for each installation. | [0022](adr/0022-ask-github-for-changes.md) |
| Sign-in and sessions | Use Better Auth with GitHub sign-in and PostgreSQL sessions. | [0014](adr/0014-use-better-auth-for-sign-in.md) |
| Live review retrieval | Read the diff and selected files by commit through the GitHub API. Keep them in memory. | [0015](adr/0015-selective-retrieval-for-live-reviews.md) |
| Repeated reviews | After a push, take over the results of bundles whose code and context did not change. | [0029](adr/0029-reuse-unchanged-results.md) |
| Operational records | Keep review traces in PostgreSQL. Write logs as JSON lines without error messages. | [0016](adr/0016-operational-records.md) |
| Alerts | Save alerts in PostgreSQL and email them with Resend. | [0017](adr/0017-alert-emails.md) |
| Backups | Encrypt each dump with a public key. Keep it for 14 days. | [0018](adr/0018-encrypted-backups.md) |
| Releases | Migrate the database before the apps change. | [0019](adr/0019-kustomize-and-migration-first-releases.md) |

## 18. Trade-offs and Limitations

| Choice | Cost or limitation | When to reconsider |
| --- | --- | --- |
| Shared backend and database | A slow query or incompatible schema change can affect both API and worker. | Mixed-load tests show persistent contention after tuning. |
| Redis and PostgreSQL | Dispatch and recovery must reconcile two stores. | Reconciliation costs outweigh the benefit of separate queue capacity. |
| Evidence-based verification | Missing intent may leave questions unresolved. A verified code claim still cannot demonstrate a browser interaction. | Labeled evaluations or observed sessions show where more evidence would improve decisions. |
| Restricted inference routing | Fewer eligible providers can increase latency or leave gaps. | Reassess compliant endpoints when coverage or latency suffers. Keep privacy requirements in force. |
| Worker outside Docker | It has the rights of the user, so the AI tools must be limited strictly. | A tool cannot be limited, or containers can use the tools without their credentials. |
| Accounts of the user for AI | Slopslap cannot enforce retention, cost, or availability. | A provider forbids the use, or users need stronger guarantees. |

GitHub publication and PostgreSQL updates can fail independently. A timeout can leave the visible summary briefly behind the dashboard. Reconcile by revision and publication reference before retrying. A last-minute change on GitHub can still race the final eligibility check. Exercise that case in integration testing.

Complete user journeys in a browser, autonomous fixes, and stacked pull requests remain outside the MVP. The system can describe likely user impact from code evidence, and [record a single defect](adr/0024-record-confirmed-defects.md) if the operator wants that. A human still decides whether to merge.

## 19. Open Questions

The [requirements register](requirements.md#9-open-questions) tracks cross-document questions. [ADR 0009](adr/0009-repository-removal-recovery.md) resolves the recovery window for confirmed removal. Temporary loss of access still requires a fresh authorization check.

| Decision or evidence needed | Next step |
| --- | --- |
| GitHub permissions and subscriptions (OQ-01) | Test team grants, public repositories, installation changes, and event ordering against controlled repositories. |
| Scheduling and recovery | Choose the dispatcher process, claim expiry, and reconciliation interval. Prove recovery within 300 seconds under interruption. |
| Dashboard updates | Compare refresh traffic and end-to-end freshness against the five-second target. |
| Storage | Validate indexes, pool sizes, backup restoration, and deletion enforcement against representative data. |
| Self-hosting (OQ-08 to OQ-10) | Check the terms of the providers, the limits of the AI tools, and the setup of the GitHub App. |
| Inference and quality (OQ-03, OQ-04) | Select eligible models, budgets, independent datasets, and evaluation thresholds before final testing. |
| Performance and human effort (OQ-05, OQ-06) | Define larger workloads and a comparable baseline for observed review sessions. |
| Training policy (OQ-07) | Keep user data excluded. Any future consent proposal requires separate review. |

### Documentation checkpoint

- [x] Sections 1–5 cover scope, drivers, principles, and runtime boundaries.
- [x] Sections 6–19 document the approved component design, workflows, operational plan, and remaining decisions.
- [x] ADRs 0001–0010 record accepted decisions.
- [x] Change to self-hosting documented on 2026-12-28 in ADRs 0020–0022. All four parts are built.
- [x] All 19 sections approved on 2026-12-19.
