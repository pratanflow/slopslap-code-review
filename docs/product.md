# Slopslap

**Document status** — Approved

## 1. Vision

**Status** — Approved

Slopslap aims to help developers and teams deliver software with confidence as AI-assisted development accelerates the pace of code generation.

Its vision is to make software verification accessible, understandable, and trustworthy, regardless of a developer's level of technical expertise.

Slopslap seeks to bridge the gap between writing code and verifying that it works as intended. By combining automated code review, behavioral verification, understandable evidence, and AI-assisted remediation, it aims to help developers identify problems, understand their impact, and make informed decisions before merging changes.

Ultimately, Slopslap aims to reduce the time and effort required to verify software while preserving human judgment and control over what gets shipped. A coding agent may prepare a fix and open a pull request only when a user requests it. Merging the fix requires human approval.

## 2. Problem Statement

**Status** — Approved

AI can help developers write code faster, but verifying the resulting software can still require substantial manual effort.

Large pull requests can be difficult to review thoroughly. Developers may spend more time understanding changes, identifying defects, and checking the implementation against requirements than they spent writing the code.

AI code review tools can add to this workload. Developers must assess each finding to distinguish genuine defects from false positives, unnecessary refactoring suggestions, and recommendations based on incomplete context.

Repeated AI reviews can consume more tokens and increase inference costs. When a tool repeats findings, gives conflicting assessments, or suggests further changes to code that developers have already reviewed, each round can cost more time and money without improving software quality.

Even code that appears technically correct can produce behavior that conflicts with requirements. Incorrect user flows, missing business rules, and unexpected behavior may go unnoticed until manual testing or even reach production.

Developers must balance delivery speed, review effort, and confidence in software quality. The time spent verifying AI-generated changes can offset some of the productivity gains from writing code faster.

## 3. Target Users

**Status** — Approved

Slopslap is designed for people who use AI to build software and are responsible for verifying their changes. When needs conflict, the needs of primary users take priority in scope decisions. Review findings should be understandable to all groups.

### 3.1 Primary Users

#### Solo Developers

Solo developers manage the software development lifecycle from implementation through testing and deployment. Without a dedicated reviewer or QA specialist, they rely on self-review, AI-assisted code review, and manual testing to assess changes before merging.

#### Small Engineering Teams

Developers on small teams share responsibility for code review and quality assurance, especially when dedicated QA support is limited or unavailable. They review each other's pull requests, use AI to analyze changes, and manually check application behavior alongside their development work.

### 3.2 Secondary Users

#### AI-First Builders

These users rely heavily on AI coding agents to build software and may have limited experience reviewing code or assessing implementation quality. They need clear explanations and evidence to understand potential defects, assess their impact, and decide whether to accept proposed fixes.

#### Non-technical Founders

These founders use AI tools to build and refine software products with limited software engineering experience. They need to verify that the application meets business requirements and that users can complete intended tasks. Explanations of observable behavior and business impact help them evaluate technical findings.

### 3.3 Shared Characteristics

The two primary user groups typically share the following practices:

- Use AI tools for development and code review.
- Review changes through pull requests.
- Take direct responsibility for software quality.
- Perform at least some testing manually.
- Check changes against requirements before merging.

## 4. User Pain Points

**Status** — Approved

PP-01, PP-02, PP-03, PP-05, and PP-06 reflect the project owner's experience. PP-04, PP-07, and PP-08 are hypotheses. The prevalence of all eight pain points across the target user groups remains unknown.

### PP-01 — High Review Effort

Large pull requests can make it difficult for developers to understand changes, assess implementation quality, and identify defects. Reviewing AI-generated code may require more time than generating it, particularly when developers are unfamiliar with the implementation details.

### PP-02 — Unreliable AI Review Findings

AI reviewers may report intentional behavior as defects, overlook actual bugs, or recommend unnecessary abstractions and refactoring. Developers must independently evaluate these findings, reducing the time saved through automation.

### PP-03 — Repetitive Reviews and Inference Costs

Repeated review cycles can produce inconsistent findings, duplicate recommendations, and additional suggestions of limited value. Each iteration consumes developer attention and inference resources without necessarily improving software quality.

### PP-04 — Insufficient Context and Evidence

**Evidence status** — Pending Validation

Review findings may describe potential defects without providing sufficient context, reproduction steps, or evidence of their impact. Developers must investigate whether the reported behavior is reproducible and determine its actual consequences.

### PP-05 — Requirement and Behavior Mismatches

An implementation may appear technically correct while failing to satisfy business requirements or intended user journeys. These discrepancies can be difficult to identify through code inspection alone.

### PP-06 — Manual Testing and Test Data Preparation

Developers may need to repeatedly prepare test data, configure application state, and manually execute user scenarios. This process is time-consuming and susceptible to missed scenarios and inconsistent test conditions.

### PP-07 — Difficulty Understanding Technical Findings

**Evidence status** — Pending Validation

Users with limited software engineering experience may struggle to interpret technical explanations, assess the severity of reported issues, and understand how those issues affect application behavior or business outcomes.

### PP-08 — Fragmented Remediation Workflow

**Evidence status** — Pending Validation

Moving between review tools, coding agents, development environments, and testing workflows can require users to repeatedly transfer context, explain findings, and verify proposed fixes. This additional coordination increases the effort required to resolve issues.

## 5. Existing Solutions

**Status** — Approved

Developers can combine AI-assisted code review, automated testing, and manual verification to assess software quality.

### 5.1 AI-Assisted Code Review

[GitHub Copilot](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/copilot-code-review) reviews pull requests and suggests changes. Developers can ask its coding agent to address a review comment in a separate pull request targeting the original branch.

[CodeRabbit](https://docs.coderabbit.ai/knowledge-base) uses repository-specific guidelines, previous review feedback, and related issues to inform its reviews.

### 5.2 Execution-Based Code Review

[Greptile's TREX](https://www.greptile.com/blog/trex) runs targeted tests and can attach logs, screenshots, API traces, and video recordings to review findings.

### 5.3 Automated Testing Frameworks

Playwright lets developers automate browser interactions and check application behavior. Its [Trace Viewer](https://playwright.dev/docs/trace-viewer) shows test actions, page snapshots, and network activity. What a test can verify depends on the scenarios, assertions, test data, and environment.

### 5.4 Open-Source AI Review Systems

Alibaba's OpenCodeReview provides a reference implementation for studying review quality, context gathering, inference cost, and latency. At commit fcfc49c, the [review pipeline](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/agent.go#L283) processes diffs, [groups related files](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/grouping.go#L66), and lets an LLM use tools to explore the code during review. An [optional LLM-based filter](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/agent.go#L1898-L2021) evaluates generated comments before the system returns the results.

### 5.5 Areas for Further Investigation

**Evidence status** — Pending Validation

Further evaluation is needed to determine how well these approaches detect defects, avoid false positives, verify intended behavior, and reduce the time people spend assessing and resolving findings.

Slopslap will investigate two research questions through controlled experiments.

- **Risk Classifier** — Can a lightweight model guide how much review effort each change receives, reducing inference cost and latency while preserving defect recall?
- **Finding Verifier** — Can a lightweight model assess candidate findings more efficiently than an LLM-based filter while maintaining or improving precision and recall?

Fine-tuning is a candidate approach for both models. Their effectiveness and suitability for production remain unverified.

## 6. Proposed Solution

**Status** — Approved

Slopslap aims to bring code review, software verification, and assisted remediation into the pull request workflow. The six capabilities below describe the long-term product direction. Section 9 defines the MVP scope.

### 6.1 Risk-Aware Code Review

Slopslap will assess the risk of each change and adjust the depth of review accordingly. Higher-risk changes may warrant more extensive analysis, while lower-risk changes may require fewer computational resources.

### 6.2 Finding Verification

Before presenting a finding, Slopslap will evaluate it against the available code, project context, and supporting evidence. The goal is to reduce false positives and unnecessary recommendations while preserving the ability to detect genuine defects.

### 6.3 Behavioral and Requirement Verification

Slopslap will help developers check application behavior against available requirements and expected user journeys. When suitable execution environments and test data are available, it will exercise relevant scenarios and report discrepancies between expected and observed behavior.

### 6.4 Evidence-Based Reporting

Slopslap will explain each finding in plain language and identify the relevant code. Supporting evidence may include reproduction steps, screenshots, execution logs, and video recordings. Reports will distinguish observed behavior from potential consequences and explain what remains uncertain when evidence is incomplete.

### 6.5 Agent-Assisted Remediation

Users will be able to ask a coding agent to address selected findings. The agent will prepare changes in a separate pull request targeting the original pull request's branch. Merging the fix requires human approval.

### 6.6 Incremental Re-verification

Slopslap will track findings across revisions of a pull request and reassess affected areas to identify resolved, persistent, and newly introduced issues. It will aim to reuse earlier results when they remain valid and expand the review when changes affect related components or invalidate prior evidence.

## 7. Unique Value Proposition

**Status** — Approved

Slopslap aims to help developers spend less time verifying AI-generated code while maintaining confidence in what they ship.

Its value proposition centers on four outcomes.

- **Trustworthy reviews** — Reduce the effort required to distinguish genuine defects from unnecessary feedback.
- **Understandable evidence** — Help users understand what went wrong, why it matters, and how to reproduce it, regardless of their technical experience.
- **Efficient verification** — Reduce redundant analysis and allocate review resources according to the risk of each change.
- **Actionable remediation** — Help developers move from identifying a problem to reviewing a proposed fix within their existing pull request workflow.

Slopslap aims to distinguish itself by reducing the total human effort required to verify changes, from initial review through resolution. Its effectiveness relative to existing solutions remains to be validated.

## 8. Core User Journey

**Status** — Approved

This journey describes the intended experience for a developer reviewing a pull request. It covers the long-term capabilities in Section 6.

1. **Open a pull request.** The developer opens a pull request. Slopslap reviews the changes against available project context and requirements. When the environment and test data permit, it also checks relevant user flows.
2. **Inspect the evidence.** The developer reads a plain-language explanation of each finding and examines the relevant code. Where available, reproduction steps, logs, screenshots, or recordings show what happened. The report distinguishes observed behavior from possible consequences and identifies gaps in verification.
3. **Decide what needs fixing.** The developer checks whether the behavior was intentional, investigates uncertain findings, and chooses which issues to address. They can make changes themselves or ask a coding agent to prepare a fix.
4. **Review an agent's fix.** If requested, the agent opens a separate pull request against the original branch. A human reviews the proposed changes and decides whether to merge them into that branch.
5. **Recheck the changes.** When the original branch changes, Slopslap reassesses affected areas. The developer can see which findings were resolved, which remain open, and whether new issues appeared.
6. **Decide whether to merge.** The developer considers the evidence, outstanding concerns, and any checks that could not run. Even when no findings are reported, a human decides whether the original pull request is ready to merge.

## 9. MVP Scope

**Status** — Approved

The MVP focuses on reviewing GitHub pull requests and checking candidate findings before reporting them. Its goal is to test whether this workflow reduces human verification effort while preserving defect detection quality.

### In Scope

- **GitHub integration** — Users sign in with GitHub, manage connected repositories, and receive reviews when pull requests are opened or updated.
- **Code review** — Slopslap processes the diff, retrieves relevant code context, and uses a large language model (LLM) to identify potential defects.
- **Finding verification** — An LLM evaluates candidate findings against the available evidence before publication. This step establishes a baseline for comparison with other verification methods.
- **Reports and feedback** — Users receive review comments on GitHub and can inspect review history and details in a dashboard. Findings include severity, code location, a plain-language explanation, and supporting code evidence. Users can flag findings as correct or incorrect.
- **Evaluation** — A repeatable evaluation pipeline measures precision and recall on a labeled evaluation dataset. It also tracks inference cost and review latency.
- **Operational monitoring** — Slopslap records review status, errors, and token usage.
- **Installation** — Users [install Slopslap](install.md) on their own Linux machine with one command, open it in the browser, connect GitHub, and choose an AI tool that is already installed there, such as Claude Code or Codex. [ADR 0020](adr/0020-self-hosted-on-one-linux-machine.md), [ADR 0021](adr/0021-use-installed-ai-tools.md), and [ADR 0022](adr/0022-ask-github-for-changes.md) record the decisions of 2026-12-28.

Research on fine-tuning the Risk Classifier and Finding Verifier can proceed alongside MVP development. Releasing the MVP does not depend on training or deploying either model.

### Out of Scope

- Browser automation, video replay, and automatic test data seeding.
- Full verification of application behavior against requirements and user journeys.
- Agent-generated fixes and stacked pull requests for those fixes.
- GitLab and Bitbucket integrations.
- Billing, subscriptions, and enterprise administration.
- A version that the maintainer hosts for others.
- Installation on Windows or macOS.

## 10. Success Metrics

**Status** — Approved

### Primary outcome

**Human Verification Time** measures active person-minutes per pull request. Sum the time all reviewers spend reading changes, assessing findings, reproducing issues, testing behavior, and rechecking fixes across revisions. Exclude implementation work, idle time, and time spent waiting for automated checks.

Compare the median per pull request with the team's existing workflow on comparable changes. A reduction counts as success only if precision, recall, and critical defect recall are preserved.

### Quality safeguards

Evaluate the same labeled changes with and without the LLM verification step. Use the verified MVP pipeline as the baseline for subsequent model experiments.

| Metric | Definition |
| --- | --- |
| Precision | Share of reported findings confirmed as valid. |
| Recall | Share of known defects detected at least once. |
| Critical defect recall | Share of known critical defects detected at least once. |

Report the underlying counts. If a sample contains no known critical defects, critical defect recall is unmeasured. User feedback alone cannot establish recall because users may never see missed defects.

### Supporting measures

| Area | Measures |
| --- | --- |
| Review workflow | Share of rated findings marked correct, feedback coverage, review rounds per pull request, and elapsed time to merge. |
| Finding quality | F1 score, false positives per pull request, and share of findings repeated without new evidence. |
| Efficiency | Inference cost and tokens across all runs per pull request, cost per confirmed valid finding, and median and 95th percentile review latency. |
| Reliability | Completion and failure rates for review jobs, and the share of jobs triggered redundantly for the same revision. |

**Baselines and numerical targets** — TBD. Establish baselines before setting thresholds in the requirements and evaluation protocol. The [pilot runs](experiments.md#63-first-pilot-runs) are too small and provisional to serve as a baseline.

## 11. Assumptions and Risks

**Status** — Approved

**Assumptions** — Pending Validation. The following assumptions guide evaluation.

| Assumption | What could go wrong | How to check |
| --- | --- | --- |
| Solo developers and small teams spend substantial time verifying AI-assisted changes. | The project owner's experience may be uncommon, or waiting for reviewers may account for most delays. | Observe review sessions in both groups and separate active effort from elapsed time. |
| Evidence helps reviewers reach correct decisions faster. | Reviewers may spend extra time checking the evidence or trust a plausible but incorrect explanation. | Compare decision accuracy and active review time on comparable tasks with and without the evidence. |
| Filtering removes more noise than useful findings. | A second review may suppress genuine defects, including critical ones. | Inspect rejected findings and compare the quality measures in Section 10 before and after filtering. |
| Available context is sufficient to interpret the change. | Missing requirements can make intended behavior look like a defect. | Examine disputed findings against documented intent and record cases where the evidence is inconclusive. |
| Feedback represents the quality of the full review. | Users may rate only obvious errors or especially useful findings. | Compare rated and unrated findings in an independently assessed sample and report feedback coverage. |
| Repeated reviews remain affordable and timely. | Large diffs and frequent updates may increase cost and delay feedback. | Compare total cost, latency, and repeated findings by change size and revision count. |

Reviewing with installed AI tools adds two more assumptions, also pending validation. Users already have such a tool and accept that its limits also apply to reviews. The terms of the provider allow this use.

Repository access also creates a confidentiality risk. Review the source code, prompts, and logs that cross system boundaries, then define access and retention requirements before evaluating private repositories.

## 12. Future Direction

**Status** — Approved

After the MVP, the measures in Section 10 will help determine which improvements deserve further investment. The following directions carry forward the long-term journey in Section 8 without committing to a release order.

- **Reduce repeated work.** Explore which earlier findings and evidence remain valid after a revision and when a broader review is necessary.
- **Improve review efficiency.** Compare the Risk Classifier and Finding Verifier with the MVP baseline. Assess the cost of running and maintaining each model alongside its effect on defect detection.
- **Verify user journeys.** Where requirements, test data, and a suitable environment are available, explore replaying affected scenarios and showing the observed behavior through recordings.
- **Help users resolve findings.** Allow users to request a separate fix pull request from a coding agent while retaining human approval over merges.
