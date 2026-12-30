# Slopslap Development Roadmap

**Document status** — Approved

## 1. Project Goals

**Delivery strategy** — Product First, approved on 2026-12-20.

The first goal is for the maintainer to use Slopslap on a real pull request in an authorized repository. Build the GitHub review workflow and dashboard first. Once both are usable, evaluate the workflow against independent evidence before investing in model training.

### 1.1 Make the product useful

| Goal | Observable outcome | Requirements |
| --- | --- | --- |
| Review a pull request on GitHub | Opening an eligible PR starts a review. A later push updates the same summary for the current revision. Repeated deliveries create no duplicate work or comments. | FR-PR-001 through FR-PR-004, FR-REPORT-001, FR-REPORT-002 |
| Help the author assess a finding | The report identifies the affected code, trigger, evidence, and likely impact. It separates verified defects, optional advisories, unresolved questions, and gaps in coverage. | FR-REVIEW-001, FR-REVIEW-002, FR-VERIFY-001, FR-VERIFY-002, NFR-REL-001 |
| Make repeat reviews easier | An authorized reviewer can inspect history, rate a finding, and dismiss intended behavior. A later review reassesses a dismissal when the relevant behavior changes. | FR-DASH-001 through FR-DASH-003, FR-FEEDBACK-001, FR-FEEDBACK-002 |

The first live review uses the approved GitHub permissions, repository isolation, and inference safeguards. Keep merge decisions with the reviewer. Browser automation, video evidence, and agent-generated fixes remain outside the [MVP scope](product.md#9-mvp-scope).

### 1.2 Establish evidence before expanding the product

Record coverage, outcomes, latency, token usage, and cost from the first review. Use repeatable fixtures during development to catch regressions in authorization, scheduling, verification, and publication. These records help diagnose failures. They cannot establish how many defects the reviewer missed.

Once the product workflow is usable, complete the [MVP evaluation capability](requirements.md#39-evaluation-and-metrics). Compare unfiltered review with LLM verification on the same independently labeled cases under the [evaluation protocol](experiments.md#1-evaluation-protocol). Report precision, recall, critical recall, and cost together. Keep product data out of training under the [training data policy](requirements.md#model-training-data-policy).

The product succeeds when developers spend less [active verification time](product.md#10-success-metrics) while maintaining decision accuracy and missing no more defects. Measure that outcome on comparable tasks after a configuration meets the [quality criteria](requirements.md#47-ai-quality). Include time spent investigating unresolved findings.

### 1.3 Defer model development

Use LLM verification for the first release. Let measured errors, latency, and cost guide later research into lightweight verifiers, cascades, and risk classification. Training or deploying a custom model is not a release dependency.

## 2. Milestones

**Plan approved on 2026-12-20 and changed on 2026-12-28.** M07 is the first opportunity to review the maintainer's own PR on GitHub. M12 prepared a hosted beta, which is not planned any more. M13 makes Slopslap installable instead. No milestone depends on training a custom model.

Each milestone names its direct dependencies. Acceptance criteria describe observable behavior. The definition of done identifies the evidence needed to close the milestone. Link that evidence to the [requirements](requirements.md) listed under each milestone. Record skipped checks and unresolved failures. The roadmap sets no calendar estimates.

### Foundation

#### M01 — A contributor can run the project from a clean checkout

**Objective.** Make local development and CI reproducible without production credentials.

**Scope.** Monorepo layout, Next.js dashboard, NestJS API and standalone worker, shared TypeScript code, Docker packaging, and CI build and test steps.

**Deliverables.** Setup guide, example configuration without secrets, runnable application entry points, and a pipeline that builds application images and runs deterministic checks.

**Dependencies.** [Application stack](adr/0005-application-and-research-stack.md) and [packaging decision](adr/0006-docker-and-local-kubernetes.md). No earlier milestone.

**Acceptance criteria.** A clean checkout starts all three processes using the documented setup. A scripted test passes locally and in CI without paid inference. A deliberate test failure stops the build.

**Definition of done.** Record the clean setup procedure and passing and failing CI checks. Identify where contributors add requirement-linked regression tests.

**Traceability.** NFR-MAINT-001, NFR-MAINT-002.

#### M02 — A signed-in user can access only authorized repository data

**Objective.** Establish persistent identity and enforce GitHub permissions before exposing protected data.

**Scope.** PostgreSQL, Prisma migrations, GitHub App user authorization, installation identity, sessions, and permission checks.

**Deliverables.** Initial migrations, sign-in and sign-out flows, and reusable access checks for API operations.

**Dependencies.** M01 and the [repository permission matrix](requirements.md#repository-permission-matrix).

**Acceptance criteria.** Apply migrations to an empty database. Confirm that a signed-in user with access to A cannot read B through a direct request. Public visibility alone grants no access. Sign-out invalidates the session while an authorized installation remains active.

**Definition of done.** Save migration and authorization test results, including revoked access, forged requests, credential rotation, and the distinction between team grants and default organization access.

**Traceability.** FR-AUTH-001, FR-AUTH-002, FR-AUTH-003, NFR-SEC-001, NFR-SEC-002, NFR-SEC-004, BR-01.

#### M03 — An administrator can connect a repository and receive trusted events

**Objective.** Establish which repositories Slopslap may review and when that authority ends.

**Scope.** Connection management, installation changes, signed webhooks, duplicate deliveries, and recovery deadlines.

**Deliverables.** Connection operations, pre-connection data disclosure, webhook handler, and repository lifecycle tests.

**Dependencies.** M02 and [ADR 0009](adr/0009-repository-removal-recovery.md).

**Acceptance criteria.** An administrator connects and inspects a repository. An altered webhook changes no state. Replaying a valid event produces one accepted event. Disconnecting or removing the repository stops access immediately. A controlled clock demonstrates restoration at hour 719 and deletion at hour 720 for a still-disconnected repository.

**Definition of done.** Record the verified GitHub permissions and event subscriptions. Demonstrate that a stale removal event cannot erase a restored connection or affect another repository.

**Traceability.** FR-REPO-001, FR-REPO-002, FR-REPO-003, FR-REPO-004, NFR-SEC-005, BR-02, BR-08.

### Core product

#### M04 — Accepted reviews survive interruptions

**Objective.** Turn eligible events and manual requests into recoverable jobs.

**Scope.** Scheduling, debounce, the PostgreSQL outbox, BullMQ, Redis, worker claims, retry limits, and cancellation.

**Deliverables.** A dispatcher, a worker running a scripted review, recovery checks, and restricted queue monitoring.

**Dependencies.** M03 and [ADR 0008](adr/0008-redis-and-bullmq.md).

**Acceptance criteria.** Ready PRs start immediately. Drafts wait. Pushes at seconds 0, 20, and 55 produce one request at second 115 despite a duplicate at second 90. A manual request at second 100 replaces the timer. Repeating an active request returns the existing job. Interrupt Redis and the worker separately and demonstrate recovery without duplicate execution effects.

**Definition of done.** Save timing traces for webhook and manual acknowledgements, retry exhaustion, claim recovery, and cancellation. An eligible interrupted job resumes processing within 300 seconds in the recovery test.

**Traceability.** FR-PR-001, FR-PR-002, FR-PR-003, FR-PR-004, NFR-PERF-003, NFR-PERF-004, NFR-REL-006, NFR-REL-007, BR-03.

#### M05 — A review can retrieve evidence for the correct revision

**Objective.** Give the reviewer enough context to check a claim across files while protecting unrelated code.

**Scope.** Revision selection, diff retrieval, file bundling, scoped context retrieval, and temporary input cleanup.

**Deliverables.** Reproducible change fixtures, a retrieval component, and a record of reviewed and missing scope.

**Dependencies.** M04 and the [review pipeline](architecture.md#10-ai-review-pipeline).

**Acceptance criteria.** A fixture with a guard in another file retrieves that guard. An unrelated private repository, a synthetic credential, and a later commit remain outside the review input. A missing dependency produces an explicit coverage gap. A changed head invalidates the old work.

**Definition of done.** Retain fixture IDs and scope assertions. Verify cleanup after completion, cancellation, and failure. Keep the offline full-clone decision separate from live retrieval.

**Traceability.** FR-PR-003, FR-REVIEW-001, NFR-SEC-002, NFR-SEC-006, NFR-SEC-007.

#### M06 — The worker verifies claims before reporting them

**Objective.** Distinguish supported defects, optional advisories, refuted claims, and unresolved questions.

**Scope.** Candidate generation, OpenRouter routing, verification, partial recovery, and per-attempt usage measurement.

**Deliverables.** Shared review and verification logic, versioned prompts, structured outcomes, and token, latency, and cost records.

**Dependencies.** M05 and [the inference policy](adr/0002-use-openrouter-for-mvp-inference.md). Verify route eligibility before sending repository content.

**Acceptance criteria.** Suppress a claim refuted by a guard. Keep an intentional UX behavior out of confirmed defects. Allow at most two assessments per candidate. With no eligible route, send no repository content and disclose the gap. Recover two of three independent failures from a 17-of-20 review to reach 19 of 20 without repeating successful checks.

**Definition of done.** Save deterministic before-and-after cases, evidence of route enforcement, assessment counts, and reconciled usage. Record live integration checks separately from routine tests.

**Traceability.** FR-REVIEW-001, FR-REVIEW-002, FR-VERIFY-001, FR-VERIFY-002, FR-EVAL-001, NFR-REL-001, NFR-REL-002, NFR-SEC-006, NFR-MAINT-003, BR-04, BR-09.

#### M07 — The maintainer can review a real PR on GitHub

**Objective.** Complete the first authorized review from PR opening to a readable GitHub report.

**Scope.** A single updatable summary, selective inline comments, and reconciliation after interrupted publication.

**Deliverables.** GitHub publisher, stored publication references, and an end-to-end review walkthrough.

**Dependencies.** M06. Exercise access, revision, privacy, and retry safeguards before the live walkthrough.

**Acceptance criteria.** Open a PR in an authorized repository, inspect the report, and push a revision. The existing summary updates with the current head, coverage, evidence, and likely impact. Only verified Critical and High defects with valid diff locations receive inline comments. A superseded result cannot publish. Simulate a timeout after publication and verify that retrying creates no duplicate comment.

**Definition of done.** Record the reviewed revisions and publication IDs, confirm the outcome on GitHub, and reconcile usage and coverage. Keep the merge decision with the maintainer. Complete the authenticated report link in M08.

**Traceability.** FR-REPORT-001, FR-REPORT-002, FR-PR-003, NFR-REL-003, BR-05, BR-07.

### Complete MVP

#### M08 — Reviewers can inspect reports and manage repositories

**Objective.** Let reviewers move from GitHub to the correct report and distinguish current results from history.

**Scope.** Dashboard overview, report details, status updates, repository settings, and manual review actions.

**Deliverables.** Authorized Next.js views, API queries, and links from GitHub summaries to revision-specific reports.

**Dependencies.** M07 and the access checks from M02.

**Acceptance criteria.** Open two revisions of one PR and verify that only the latest eligible report is current. Display partial and failed runs distinctly. Revoke access and confirm that a saved link and a direct API request both fail. Only repository administrators can change settings.

**Definition of done.** Record browser and API checks for empty, active, completed, partial, failed, and unauthorized views. Measure dashboard read latency and visible status delay against the 500 ms and five-second P95 targets.

**Traceability.** FR-DASH-001, FR-DASH-002, FR-DASH-003, FR-REPORT-001, FR-PR-004, NFR-PERF-002, NFR-PERF-005, BR-01, BR-02.

#### M09 — Reviewers can correct feedback and dismiss intended behavior

**Objective.** Reduce repeat review work while preserving reliable feedback and usage totals.

**Scope.** Ratings, dismissal and reversal, reassessment, feedback metrics, and role-specific usage views.

**Deliverables.** Feedback controls, dismissal records, reconciled dashboard counts, and usage summaries based on M06 measurements.

**Dependencies.** M08.

**Acceptance criteria.** Changing or withdrawing a rating leaves at most one current rating per user and finding. A rating alone never dismisses a finding. An unchanged dismissal survives an unrelated edit in the same PR. A changed caller prompts reassessment. A failed 100-token attempt and a successful 300-token retry total 400 tokens even after event replay.

**Definition of done.** Show that GitHub and dashboard active counts agree. Verify that only authorized administrators see repository token totals and that repository views expose no internal costs. Keep rating metrics separate from benchmark precision and recall.

**Traceability.** FR-FEEDBACK-001, FR-FEEDBACK-002, FR-DASH-001, FR-DASH-004, FR-EVAL-001, FR-EVAL-002, BR-02, BR-06, BR-10.

#### M10 — Operators can detect and investigate failures safely

**Objective.** Verify the integrated system under failure and load before inviting beta users.

**Scope.** Security regression tests, operational metrics, alerting, retention, and mixed-workload tests.

**Deliverables.** [System test results](architecture.md#16-testing-strategy), operator dashboards, alert checks, and recovery procedures.

**Dependencies.** M09. Earlier milestones enforce their own access and privacy rules as they ship.

**Acceptance criteria.** Trace a failed and retried review without exposing seeded private content. Trigger alerts for blocked inference and missed recovery. Test encrypted storage, backups, transport, credential rotation, repository isolation, and expiration of each operational record class. Exercise 100 accounts and 200 repositories with five overlapping reviews and 500 completed jobs in 24 hours. Measure 1,000-line reviews separately against the 180-second P95 target.

**Definition of done.** Publish an internal test report with environment, sample sizes, observed percentiles, failures, and unresolved risks. Record service availability and completion probes for M12. Keep calendar-month availability pending until a full observation window exists.

**Traceability.** NFR-SEC-001, NFR-SEC-002, NFR-SEC-003, NFR-SEC-004, NFR-SEC-005, NFR-SEC-006, NFR-SEC-007, NFR-SEC-008, NFR-OBS-001, NFR-OBS-002, NFR-OBS-003, NFR-OBS-004, NFR-OBS-005, NFR-PERF-001, NFR-SCALE-001, NFR-REL-004, NFR-REL-005.

### Validation and launch

#### M11 — The team can measure what verification changes

**Objective.** Determine whether verification removes false reports while preserving detection of independently labeled defects.

**Scope.** [Pilot collection](dataset.md#24-pilot-scope-and-admission-checks), Gold annotation, dataset checks, evaluation CLI, and EXP-001 versus EXP-002.

**Deliverables.** A versioned case inventory with exclusions, reproducible run records, and a paired B1/B2 comparison.

**Dependencies.** M10, eligible independent sources, and the [evaluation protocol](experiments.md#1-evaluation-protocol).

**Acceptance criteria.** Reuse identical generated candidates. Recompute metrics from stored decisions without inference. A fixture with three true positives, one false positive, and two misses yields 75% precision and 60% recall. An incomplete run retains its failures and returns a nonzero exit status. Record quality criteria before any final evaluation.

**Definition of done.** Document the quality decision, missing evidence, cost, and latency. Separate the completion of the evaluation from a passing quality decision. A pilot with insufficient critical examples remains inconclusive. Keep developer time savings unclaimed until observed sessions support them.

**Traceability.** FR-EVAL-003, FR-EVAL-004, FR-EVAL-005, NFR-AI-001, NFR-AI-002, NFR-AI-003, NFR-AI-004, BR-10.

#### M12 — Operate a recoverable Kubernetes early beta

**Status.** Stopped on 2026-12-28 by [ADR 0020](adr/0020-self-hosted-on-one-linux-machine.md). The Kubernetes files, releases, rollbacks, and restores were built and rehearsed in a local cluster ([evidence](setup.md#18-m12-evidence)). The rollout to a hosted environment was not done and is not planned any more. [ADR 0027](adr/0027-remove-kubernetes.md) deleted the files.

**Objective.** Make the verified workflow available to early users with a tested rollback path.

**Scope.** Kubernetes deployment, migration compatibility, backup restoration, operational monitoring, and controlled beta rollout.

**Deliverables.** Deployment configuration, release and rollback instructions, a readiness decision, and an operator record of the rollout.

**Dependencies.** M10 operational evidence, M11 evaluation evidence, [ADR 0010](adr/0010-kubernetes-for-early-beta.md), and a documented choice of cluster, storage, and secret management.

**Acceptance criteria.** Rehearse the [deployment procedure](architecture.md#15-deployment-architecture) during an active review. Verify that eligible work resumes within 300 seconds and produces one summary. Roll back against the migrated schema. Restore a backup and confirm that expired or disconnected data cannot become accessible. Verify monitoring and the authorized PR workflow in the target environment.

**Definition of done.** Record the release decision and unresolved risks before inviting users. Keep a blocked rollout open. After rollout, verify an authorized beta review, record the deployed versions, and track the 99% completion and 99.5% monthly availability targets over their defined windows.

**Traceability.** NFR-REL-003, NFR-REL-004, NFR-REL-005, NFR-REL-007, NFR-SEC-003, NFR-OBS-003, BR-08.

### Self-hosting

#### M13 — A user can install Slopslap on their own machine

**Objective.** A user installs Slopslap with one command, sets it up in the browser, and gets reviews from the AI tool that is already on the machine.

**Scope.** Four parts, each with its own pull request. The first comes first because the others depend on its result.

| Part | Result | Requirements |
| --- | --- | --- |
| 1. AI tools (built, not yet used with a real account) | The worker reviews with Claude Code or Codex, limited so that code under review has no effect on the machine. OpenRouter keeps working. | FR-SETUP-003, NFR-SEC-009 |
| 2. Setup in the browser (built, not yet used with the real GitHub) | Setup code, GitHub App, operator, and choice of the AI tool. | FR-SETUP-002, FR-SETUP-003 |
| 3. Changes without webhooks (built, not yet used with the real GitHub) | Slopslap notices new revisions by asking GitHub. | FR-PR-001, NFR-PERF-006 |
| 4. Installer (built, tested on Ubuntu 24.04) | Install, start with the machine, update in a terminal or from the dashboard, and uninstall. | FR-SETUP-001, FR-SETUP-004, FR-SETUP-005 |
| 5. Settings (built, not yet used with a real domain) | Domain, backups, operators, and state of the machine in the dashboard. | FR-SETUP-006 |

**Dependencies.** M01–M10, [ADR 0020](adr/0020-self-hosted-on-one-linux-machine.md), [ADR 0021](adr/0021-use-installed-ai-tools.md), [ADR 0022](adr/0022-ask-github-for-changes.md), and [ADR 0025](adr/0025-settings-of-the-machine.md).

**Acceptance criteria.** On a clean Linux machine without a public address, a user goes from the install command to a published review without editing a file. Hostile instructions in a pull request neither read a file nor run a command. An update during a review produces one summary.

**Definition of done.** Record the tested systems and versions of the AI tools, and the skipped checks. Before others are invited to install it, resolve the terms of the providers (OQ-08). The license (OQ-11) is chosen.

**Still open.** One installation with the real GitHub and a real AI account, and the decisions in OQ-08 and OQ-10. The [evidence](setup.md#19-m13-evidence) so far uses a simulated GitHub and AI.

**Traceability.** FR-SETUP-001 through FR-SETUP-006, NFR-PERF-006, NFR-SEC-009.

## 3. Dependency Map

The main path follows the [Product First strategy](#1-project-goals). Each arrow represents a prerequisite for closing the next milestone. The additional links show earlier evidence that must be checked again at a later stage.

```mermaid
flowchart TD
    M01["M01 · Reproducible setup"] --> M02["M02 · Identity and access"]
    M02 --> M03["M03 · Connections and webhooks"]
    M03 --> M04["M04 · Recoverable jobs"]
    M04 --> M05["M05 · Revision-scoped context"]
    M05 --> M06["M06 · Review and verification"]
    M06 --> M07["M07 · GitHub reports"]
    M07 --> M08["M08 · Dashboard"]
    M02 -.->|Recheck permissions| M08
    M08 --> M09["M09 · Feedback and usage"]
    M09 --> M10["M10 · Integrated system tests"]
    M10 --> M11["M11 · Evaluation evidence"]
    M11 --> M12["M12 · Hosted beta (stopped)"]
    M10 -.->|Operational evidence| M12
    M10 --> M13["M13 · Self-hosting"]
```

| Handoff | Evidence the next milestone needs |
| --- | --- |
| M06 → M07 | Verified outcomes, revision identity, coverage, and usage for the report. Withhold publication if access or the current head cannot be confirmed. |
| M07 → M08 | Stable publication references and review history. Recheck M02 permissions even when a user follows a previously valid link. |
| M10 → M11 | A reproducible workflow with observable failures. Independent labels are also required to measure missed defects. |
| M10 and M11 → M12 | Security and recovery checks, workload measurements, a recorded quality decision, and the unresolved risks. Apply the [release rules](#42-early-beta-decision) before inviting users. |

The beta path uses the existing LLM verification workflow. Custom model training, browser automation, and agent-generated fixes remain outside the critical path.

## 4. Release Strategy

**Change of 2026-12-28.** There will be no hosted beta. The maintainer uses the self-hosted version first. A public release for others follows only when M13 is done, the terms of the AI providers are clear, a license is chosen, and the [quality decision](#42-early-beta-decision) is recorded. Each user then runs their own installation, so the maintainer cannot pause it. A serious problem needs a new version and a public notice. The sections below describe the earlier plan, and their checks of security, privacy, and quality still apply.

**Decision** — Controlled Beta, approved on 2026-12-20. Limit early access to a small invited group. Explain known limitations before a participant connects a repository. Reviewers retain responsibility for checking changes and deciding whether to merge.

### 4.1 Release stages

| Stage | Earliest milestone | Audience and purpose | Evidence to proceed |
| --- | --- | --- | --- |
| Internal Alpha | M07 | The maintainer reviews an authorized PR on GitHub. | Confirm correct revision, one summary, selective inline comments, and safe retries. |
| Private Alpha | M09 | Invited collaborators exercise the dashboard, feedback, and dismissal flows. | Verify repository isolation, current permissions, privacy controls, and consistent report counts for the participating repositories. |
| Release Candidate | M11 | The maintainer assesses the proposed build before expanding access. | Record M10 results, the M11 quality decision, and any missing evidence. |
| Controlled Beta | M12 | A small group of invited developers tries the existing MVP workflow on authorized repositories. | Apply the decision below and complete the [deployment rehearsal](architecture.md#15-deployment-architecture). |

An invitation grants access to the release only. Repository access still follows the [GitHub permission matrix](requirements.md#repository-permission-matrix). Participation grants no permission to train on user data.

### 4.2 Early beta decision

Check security, privacy, and reliability first. Hold invitations if a required check fails or remains unverified. Record the results of recovery, rollback, monitoring, and access tests in the target environment. Track monthly availability over a complete observation window after rollout.

| M11 quality decision | Release action |
| --- | --- |
| Pass | Proceed with the invited rollout once operational checks pass. |
| Inconclusive because independent evidence is sparse | The existing MVP workflow may enter Controlled Beta if no measured safeguard has failed. Record the missing evidence, disclose its effect to participants, and identify how it will be collected. Keep the quality decision inconclusive. |
| Inconclusive because thresholds are unset or runs are incomplete or incompatible | Hold invitations. Resolve the evaluation issue and repeat the comparison. |
| Fail | Block the affected build. Investigate the regression and reassess it under the [evaluation protocol](experiments.md#1-evaluation-protocol). |

For example, a benchmark with no critical defects cannot establish critical recall. Tell participants that critical recall is unmeasured and ask them to retain their existing review checks. A measured regression in recall blocks the build even if verification reduces token cost.

The limited rollout does not qualify an experimental model for integration. Under [NFR-AI-002](requirements.md#nfr-ai-002--require-both-absolute-and-comparative-quality), a candidate needs a passing quality decision before integration consideration.

### 4.3 Monitor and pause the rollout

Record the build, evaluation run IDs, operational checks, limitations communicated to participants, and release decision. After rollout, verify an authorized review and monitor failed or partial jobs, recovery time, duplicate publication, and access denials.

Pause invitations if a required safeguard fails. Stop affected processing immediately on unauthorized access or a privacy violation. Reconcile in-flight publications before retrying or rolling back. Record the incident and repeat the affected checks before resuming. Keep the beta invitation-only until a separate expansion decision.

## 5. Risks and Mitigations

Review these risks at the milestone that first exposes them and again before expanding access. Record the affected build, evidence, action taken, and remaining uncertainty with the release decision. Follow the [rollout pause procedure](#43-monitor-and-pause-the-rollout) when a required safeguard fails.

| Risk | Early warning | Response and verification | Milestones |
| --- | --- | --- | --- |
| False positives | Reviewers repeatedly dismiss intentional behavior or a report omits a relevant guard. | Reproduce the claim with the exact context the verifier saw. Check for missing requirements or callers, then add a regression case. Measure precision on independent labels. | M05–M07, M09, M11 |
| Missed defects | A known defect is absent from the report or survives only as an unresolved question. | Compare the original candidates with the verified report to locate the miss. Track critical recall separately. Block a build with a measured regression. | M06, M11–M12 |
| Rising inference cost | Repeated retrieval, retries, or verification calls increase tokens per PR. | Break down usage by stage. Enforce the approved retry limits and record any coverage lost when a budget is exhausted. Compare cost changes on matched cases before adopting them. | M06, M09–M11 |
| Repository data exposure | A synthetic marker appears in another repository's context, telemetry, or an unauthorized request. | Stop affected processing. Check repository scope and routing on initial calls, retries, and fallbacks. Repeat isolation and zero-retention checks before resuming. | M02–M03, M05–M06, M10 |
| Duplicate reviews or comments | The same delivery creates multiple jobs, or a timeout leaves publication uncertain. | Reconcile the [transactional outbox](adr/0008-redis-and-bullmq.md), review state, and GitHub references. Replay the failure and verify one summary, one usage record per call, and no repeated inline comment. | M04, M07, M09 |
| Provider dependency | An eligible endpoint disappears, throttles requests, or changes its terms. | Stop affected calls when no compliant route remains. Evaluate alternatives against privacy, quality, cost, and latency requirements before switching. | M06, M10–M12 |
| Code under review controls an AI tool | A test request with hostile instructions reads a file or runs a command. | Do not offer the tool. Repeat the test for each new version. | M13 |
| Provider forbids or limits the use | The terms change, sign-ins stop working, or reviews often wait for the limit of a plan. | Offer an API key or OpenRouter instead. Check the terms before each public release. | M13 |
| Installations differ | The installer fails on a system or with a tool version that was not tested. | List what was tested. Check before changing anything, and name what is missing. | M13 |
| Low-quality generated code | A large change duplicates business rules or passes tests that omit the affected user flow. | Trace each behavior change to an acceptance criterion. Exercise the affected flow with repeatable fixtures and retain a regression case for each fix. | M01–M12 |
| Maintainer overload | Unresolved incidents and manual release checks repeatedly displace planned work. | Prioritize reliability fixes, automate repeated checks, and defer optional work. Revisit the support workload before inviting more users. | M07–M12 |
| Overengineering | A proposed service, queue, or abstraction has no demonstrated workload or ownership need. | Identify the requirement or measured bottleneck. Test a smaller change first and record significant architecture changes in an ADR. | M01–M12 |

## 6. Future Roadmap

**Direction approved on 2026-12-20.** V1.1–V1.4 describe the proposed sequence after the MVP. Reassess priorities using [product success metrics](product.md#10-success-metrics), observed review sessions, and operating costs before starting each phase. Release dates, implementation choices, and rollout approvals remain open.

### V1.1 — Review Intelligence

**Goal.** Help reviewers spend less time investigating weak findings while preserving detection of consequential defects.

Use the M11 baseline to identify whether errors originate in retrieval, generation, or verification. Compare context selection, a fine-tuned Finding Verifier, and selective escalation using the [experiment registry](experiments.md#3-experiment-registry). Evaluate the Risk Classifier separately once risk labels and a comparison protocol are available. Check whether prior evidence remains valid after a push before reusing it.

**Decision evidence.** Compare end-to-end precision, recall, critical recall, latency, token use, and operating cost. Include missed defects from any change that receives less review. Advance only candidates that pass the [quality safeguards](requirements.md#47-ai-quality).

### V1.2 — Automated QA

**Goal.** Let a developer reproduce an affected user journey without manually rebuilding the test database for every scenario.

Select a flow with an explicit expected outcome. Provision an isolated sandbox for the reviewed revision, seed scenario-specific data, run the browser steps, and clean up after success, failure, or cancellation. Before executing repository code, define the sandbox permissions, resource limits, network access, and credential boundaries.

**Decision evidence.** Repeat the same scenario from a clean state and compare outcomes. Verify that one scenario cannot affect another. Report setup failures separately from application defects. Record developer setup time and the cost of each run.

### V1.3 — Visual Evidence

**A first part was built on 2026-12-29.** [ADR 0024](adr/0024-record-confirmed-defects.md) records single confirmed defects, without V1.2 and without the complete application. [ADR 0026](adr/0026-record-a-change-on-request.md) records what a pull request does when somebody presses a button, with the same limits. The rest of this section remains planned.

**Goal.** Help a reviewer understand what happened, where the flow diverged from the requirement, and who could be affected.

Use reproducible V1.2 scenarios to attach short recordings, steps, and the expected and observed outcomes to a finding. Label simulated consequences separately from recorded behavior. For example, a replay may show a blocked checkout. Lost sales remain a possible consequence unless independently measured.

**Decision evidence.** Verify that the recording matches the reviewed revision and cited requirement. Test redaction, access, and retention before sharing recordings. Compare the time and accuracy of reviewer decisions with and without video evidence.

### V1.4 — Autonomous Fix

**Goal.** Let an authorized developer request a focused fix from a verified finding while retaining human control over merges.

Offer a user-triggered action to start a coding agent. Recheck permissions and the current head, reproduce the defect, prepare a scoped change, and run the relevant regression checks. Open a separate stacked PR targeting the original PR branch. Link it to the finding, evidence, and test results. If the original head changes, revalidate the fix against the new revision before presenting it as current.

**Decision evidence.** Demonstrate a regression case that fails before the fix and passes afterward. Report unrelated edits, skipped checks, and unresolved risks. Confirm that the reviewer can reject the proposal without changing the original branch and that only a human can authorize a merge.

### Documentation progress

- [x] Section 1 — Product First delivery strategy approved.
- [x] Section 2 — Twelve milestones approved. M13 added on 2026-12-28 for self-hosting, and M12 stopped. All four parts of M13 are built.
- [x] Section 3 — Mapped milestone dependencies and evidence handoffs.
- [x] Section 4 — Controlled Beta strategy approved. Release readiness remains unverified.
- [x] Section 5 — Ten risks mapped to warning signs, mitigations, and milestones.
- [x] Section 6 — Four post-MVP directions approved for planning. Implementation remains pending.
- [x] All six sections approved on 2026-12-20. Release readiness remains unverified.
- [x] [README](../README.md) approved and the documentation phase closed on 2026-12-20.
