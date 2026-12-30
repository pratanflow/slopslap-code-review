# Slopslap Software Requirements

**Document status** — Approved

## 1. Overview

**Status** — Approved

This document defines the observable behavior and quality criteria for the [Slopslap MVP](product.md#9-mvp-scope). It covers the GitHub pull request workflow for [solo developers and small engineering teams](product.md#3-target-users), from connecting a repository to reviewing findings and providing feedback.

The MVP checks candidate findings against available code and project context before publishing them. Reviewers remain responsible for merge decisions. The [long-term user journey](product.md#8-core-user-journey) also describes capabilities beyond this release.

The [success metrics](product.md#10-success-metrics) guide evaluation. The central question is whether reviewers spend less active time verifying changes while maintaining precision, recall, and critical defect recall.

Each functional requirement will have a stable identifier and measurable acceptance criteria. References to [user pain points](product.md#4-user-pain-points) explain the purpose of each requirement.

## 2. Actors and Roles

**Status** — Approved

### Human actors

These roles describe responsibilities in the review workflow. One person may perform several roles. Role names do not grant access.

| Actor | Responsibilities |
| --- | --- |
| Repository administrator | Connects repositories and manages review settings within the authority granted by GitHub. |
| Developer | Opens or updates pull requests, inspects findings, and responds to feedback. |
| Reviewer | Assesses findings and evidence, reports whether findings are correct, and helps decide whether changes are ready to merge. |
| Operator | Installs, sets up, and updates Slopslap on their machine, and monitors it. This gives no access to repositories. |

### External actors

| Actor | Interaction |
| --- | --- |
| GitHub | Provides identity and repository permissions, supplies pull request events and changes, and receives review comments. |
| OpenRouter and downstream inference providers | Process authorized review inputs and return candidate findings or verification results under NFR-SEC-006. |
| Installed AI tool and its provider | Does the same through a tool such as Claude Code or Codex that the user installed and signed in to. |

### Access boundaries

GitHub is the authority for repository access in the MVP. Slopslap must limit each user's access to the intersection of their current GitHub permissions and the access granted to Slopslap for that repository. This boundary covers stored reports and review history as well as live repository data.

Signing in alone grants no repository permissions. If a user loses access to a repository, Slopslap must also deny access to its stored review data. The integration's ability to process events or publish comments grants no additional rights to a user.

See [ADR 0001](adr/0001-use-github-repository-permissions.md) for the rationale. Functional requirements will define permissions for individual actions.

## 3. Functional Requirements

**Section status** — Approved

### Repository permission matrix

Apply these minimum permissions separately for each repository. Read access requires eligibility under FR-AUTH-002. Public visibility alone never qualifies. For connection and disconnection, verify administrative authority under FR-REPO-001 and FR-REPO-003. Section 3.8 defines separate operator privileges.

| Capability | Read | Write | Admin |
| --- | --- | --- | --- |
| View dashboard | Yes | Yes | Yes |
| View review history | Yes | Yes | Yes |
| View findings | Yes | Yes | Yes |
| Submit feedback | No | Yes | Yes |
| Dismiss findings | No | Yes | Yes |
| Request a manual re-review | No | Yes | Yes |
| View token usage | No | No | Yes |
| Configure repository settings | No | No | Yes |
| Connect or disconnect a repository | No | No | Yes |

### 3.1 Authentication and Authorization

#### FR-AUTH-001 — Sign in with GitHub

**Description** — Establish the user's identity before granting access to protected Slopslap features.

**Actors** — Repository administrator, developer, reviewer, GitHub.

**Preconditions** — The user has no active Slopslap session.

**Main flow**

1. The user selects GitHub sign-in.
2. GitHub confirms the user's identity.
3. Slopslap starts a session for that identity and checks repository access separately under FR-AUTH-002.

**Alternative flows** — If the user cancels or identity verification fails, Slopslap keeps the user signed out and offers a retry.

**Acceptance criteria**

- Successful sign-in establishes a session for the verified GitHub account.
- Cancellation and failed verification each leave the user without an authenticated session or protected data.
- Signing in with a different account does not carry over the previous account's repository access.

#### FR-AUTH-002 — Restrict repository dashboards and stored review data

**Description** — Protect each repository's dashboard, reports, history, and usage data independently of the visibility of its source code. Apply the [access boundaries](#access-boundaries) to both pages and underlying data requests.

**Actors** — Repository administrator, developer, reviewer, GitHub.

**Preconditions** — A user requests a protected resource associated with a repository connected to Slopslap.

**Main flow**

1. Slopslap identifies the signed-in user and the repository that owns the requested resource.
2. Slopslap verifies that both the user and the integration retain access. For any repository, public or private, the user must own the repository or have explicit repository access granted individually or through a GitHub team assigned to that repository.
3. Slopslap returns only the authorized resource.

**Alternative flows**

- A signed-out visitor must sign in before accessing protected resources.
- Public read access, organization membership alone, and submitting a pull request do not qualify a user for dashboard access. Public review comments remain available on GitHub.
- If access has been revoked or cannot be verified, Slopslap withholds protected data. A user may retry after a temporary verification failure.

**Acceptance criteria**

- The owner and a directly authorized collaborator can each view a connected public repository's review report while both the user and the integration retain access.
- An anonymous visitor and a signed-in user with only public read access receive no protected data through the dashboard, a saved report link, or a direct data request.
- A user authorized only for repository A cannot retrieve a report belonging to repository B by changing a repository or report identifier.
- Once GitHub reports that the user's last qualifying grant has been revoked, the next request for a stored report is denied even if the session remains active and the repository is public.
- A failed authorization check returns no protected content, including previously generated reports.
- A member of a team explicitly granted access to a public repository can view its reports without an individual grant. Organization membership or default organization permissions alone do not qualify.
- Removing the user from that team or removing the team's repository grant denies the next request once GitHub confirms the change, unless another qualifying grant remains.
- A user who retains an individual grant or a grant through a second authorized team retains access within the remaining permissions.

#### FR-AUTH-003 — Sign out

**Description** — Let users end their current Slopslap session.

**Actors** — Repository administrator, developer, reviewer.

**Preconditions** — The user has an active session.

**Main flow**

1. The user signs out.
2. Slopslap ends the current session and displays a signed-out view.

**Alternative flows** — If the session has already expired, Slopslap displays the signed-out view.

**Acceptance criteria**

- After sign-out, reusing the ended session to request a protected report returns no report data.
- Signing out again leaves the user signed out.

### 3.2 Repository Management

**Status** — Approved

#### FR-REPO-001 — Connect a GitHub repository

**Description** — Enable pull request reviews for a selected repository.

**Actors** — Repository administrator, GitHub.

**Preconditions** — The user is signed in under FR-AUTH-001.

**Main flow**

1. The administrator selects a repository and requests a connection.
2. Slopslap verifies that the user can administer the repository and that the integration has the access needed to review changes and publish comments.
3. Slopslap activates the connection and displays the repository's identity and connection status.

**Alternative flows** — If either permission check fails or cannot be completed, Slopslap leaves the connection unchanged. If the repository is already connected, it displays the existing connection to the authorized administrator.

**Acceptance criteria**

- Connecting repository A enables reviews for A without enabling them for repository B.
- Repeating a successful request leaves exactly one active connection for that repository.
- Dashboard access alone cannot activate a connection. Missing integration permissions prevent activation even when the user is an administrator.

#### FR-REPO-002 — Inspect repository connections

**Description** — Let users identify which connected repositories they can access.

**Actors** — Repository administrator, developer, reviewer, GitHub.

**Preconditions** — The user is signed in.

**Main flow**

1. The user opens the repository list.
2. Slopslap applies FR-AUTH-002 to each repository and displays the permitted entries.
3. The user selects an entry to view its review history, subject to a fresh authorization check.

**Alternative flows** — When no repository is available, Slopslap shows an empty state. If authorization cannot be verified, it withholds the affected entries.

**Acceptance criteria**

- A user authorized for A but not B sees A and receives no name, identifier, or review metadata for B in the list response.
- If access is revoked between listing and selection, opening the entry returns no protected data.

#### FR-REPO-003 — Disconnect a GitHub repository

**Description** — Stop automatic reviews for a repository without affecting other connections.

**Actors** — Repository administrator, GitHub.

**Preconditions** — The user is signed in and the repository is connected.

**Main flow**

1. The administrator selects the repository and requests disconnection.
2. Slopslap verifies the user's current administrative authority for that repository.
3. Slopslap deactivates the connection and confirms the change.

**Alternative flows** — If authority is absent or cannot be verified, the connection remains unchanged. Repeating a completed disconnection leaves the connection inactive.

**Acceptance criteria**

- Pull request events received after disconnection start no new reviews for that repository.
- Disconnecting A leaves B's connection unchanged.
- A user with dashboard access alone cannot disconnect a repository.

#### FR-REPO-004 — Retain and restore disconnected repository data

**Description** — Allow recovery for 30 days after disconnection while preventing access to retained data during that period.

**Actors** — Repository administrator, GitHub.

**Preconditions** — A repository has been disconnected under FR-REPO-003.

**Main flow**

1. At disconnection, Slopslap blocks dashboard and direct data access, stops using credentials for that repository, and invalidates credentials dedicated to it. Other connected repositories retain their authorized access.
2. Slopslap retains review reports, findings, user feedback, and repository configuration until 30 days after the original disconnection.
3. If the repository remains disconnected at expiry, Slopslap deletes the retained records.

**Alternative flows**

- If an administrator reconnects the same repository under FR-REPO-001 before expiry, Slopslap cancels the pending deletion and restores access under FR-AUTH-002 using current permissions.
- A failed reconnection or repeated disconnect request leaves the original expiry unchanged.
- A connection at or after expiry starts without the previous records.

**Acceptance criteria**

- During disconnection, even a previously authorized administrator cannot retrieve retained data through a saved report link or direct request.
- A successful reconnection on day 29 restores all four retained categories. The original deadline no longer triggers deletion. A different repository with the same name cannot recover the records.
- At 30 elapsed days (720 hours), records for a still-disconnected repository are deleted and cannot be restored by reconnecting.
- Raw source files and diffs are excluded from the recovery window. Slopslap discards them as soon as processing no longer requires them, including after failure or cancellation.
- After disconnection, Slopslap cannot use a shared credential to access the disconnected repository. Other authorized connections remain operational.

#### Model training data policy

**MVP policy** — Approved. Slopslap must exclude user data from model training and fine-tuning. This includes source code, diffs, prompts, findings, reports, and feedback collected through the product, including data from public repositories. The restriction also applies to training by providers that Slopslap selects through OpenRouter. An installed AI tool uses the account of the user, so its settings decide about training. FR-SETUP-003 requires a notice about this. Training experiments must use independently sourced datasets.

Feedback may inform product quality metrics. Connecting a repository, submitting feedback, or retaining records under FR-REPO-004 grants no training permission.

**Verification** — Trace a sample review and its feedback through the evaluation workflow. Confirm that neither enters a training dataset or training export. For OpenRouter and each downstream provider, verify that the applicable terms and settings exclude training on those inputs and outputs.

**Future direction** — Once Slopslap has active users, revisit explicit opt-in for training. Participation must remain off by default. Before rollout, define who can authorize use, which data and purposes the permission covers, and how withdrawal works. Only data covered by explicit permission may be used. Existing records remain excluded unless explicitly covered.

### 3.3 Pull Request Integration

**MVP timing policy** — Approved. Review a ready pull request promptly on opening. For subsequent pushes, use a 60-second debounce window per pull request. Evaluate this initial value against review latency and inference cost (PP-03).

A pull request is eligible for automatic review while its repository is connected, the integration has access, and the pull request is open and ready for review.

#### FR-PR-001 — Start a review when a pull request becomes ready

**Description** — Start an automatic review of the current revision when a pull request first becomes eligible.

**Actors** — Developer, GitHub.

**Preconditions** — The repository is connected under FR-REPO-001. GitHub reports a pull request state change, or a regular check finds one ([ADR 0022](adr/0022-ask-github-for-changes.md)).

**Main flow**

1. Slopslap checks the current pull request state and identifies the latest head commit.
2. For a newly opened, ready pull request or a draft marked ready, Slopslap requests one review without the push delay.

**Alternative flows** — Drafts wait until marked ready. On reopening, reuse a completed review if it still applies to the current changes. Otherwise request a review. Duplicate events do not create additional work.

**Acceptance criteria**

- Opening a ready pull request schedules one review without waiting 60 seconds.
- Opening a draft and pushing three commits schedules no reviews. Marking it ready schedules one review of the latest commit.
- Replaying the same opening event produces no additional review, even after the first review finishes.
- Without webhooks, a pull request that was open before the repository was connected starts no review until it changes.

#### FR-PR-002 — Combine consecutive pushes into one review

**Description** — Limit repeated review work by waiting for a pause in changes to each eligible pull request (PP-03).

**Actors** — Developer, GitHub.

**Preconditions** — An eligible pull request receives a new head commit.

**Main flow**

1. Slopslap confirms the latest revision and starts a 60-second window when it detects the change.
2. Each distinct new head detected before expiry replaces the pending revision and restarts the window.
3. At expiry, Slopslap rechecks eligibility and the current revision. If both still match, it requests one review for that revision.

**Alternative flows** — Duplicate notifications and delayed events for obsolete revisions do not restart the timer. If the expiry check discovers a newer head, start a new window for that head. Apply FR-PR-003 when eligibility changes.

**Acceptance criteria**

- For pushes detected at 0, 20, and 55 seconds, no push-triggered review is requested before second 115. At second 115, exactly one request is due for the final revision.
- A duplicate notification at second 90 leaves the deadline at second 115.
- Pushes to another pull request in the same repository do not change this deadline.

#### FR-PR-003 — Prevent obsolete reviews from publishing findings

**Description** — Keep results tied to the revision that was reviewed.

**Actors** — Developer, repository administrator, GitHub.

**Preconditions** — A review is pending or running.

**Main flow**

1. Slopslap drops obsolete pending work and attempts to cancel running work when a newer revision supersedes it or the pull request becomes ineligible.
2. Before publishing, Slopslap verifies eligibility and checks that the reviewed head matches the current head.

**Alternative flows** — If cancellation fails, suppress obsolete results. If the current state cannot be verified, withhold publication until it can be verified.

**Acceptance criteria**

- Closing, merging, returning to draft, or disconnecting the repository during the delay prevents the pending review from starting.
- If revision B replaces A before publication, a late result for A produces no new GitHub comments and is never presented as the current report for B.
- No new findings are published while eligibility or the current revision is unknown.

#### FR-PR-004 — Request a manual re-review

**Status** — Approved

**Description** — Let authorized users request a fresh review of an eligible pull request.

**Actors** — Developer, reviewer, repository administrator.

**Preconditions** — The user is signed in and requests a review of a connected pull request.

**Main flow**

1. Slopslap verifies current access, permission to request a review, and pull request eligibility.
2. Slopslap requests a review of the current revision immediately and clears any pending timer for that revision.

**Alternative flows** — If the same revision is already queued or running, show the existing job. Deny requests without sufficient permission or for ineligible pull requests.

**Acceptance criteria**

- A manual request during the debounce window starts one review without waiting for expiry. The old timer triggers no additional review.
- A manual request after a completed review can start a new review of the same revision.
- For a partial review of the current revision, an authorized user can request a retry of the failed scope under NFR-REL-002.
- Repeated requests while that review is active create no additional jobs.
- A user with read access alone cannot request a re-review. A rejected request creates no job and does not change an existing timer.

**Required permission** — Write or higher, subject to FR-AUTH-002.

### 3.4 AI Code Review

**Review policy** — Approved. Separate defects from non-blocking code quality advisories. Classify the observable problem regardless of who wrote the code.

#### FR-REVIEW-001 — Identify potential defects

**Description** — Identify changes that can cause incorrect behavior or measurable harm (PP-01, PP-02, PP-05).

**Actors** — Developer, reviewer, OpenRouter and downstream inference providers.

**Preconditions** — An eligible review under Section 3.3 has a revision and a readable diff.

**Main flow**

1. Examine the diff and relevant surrounding code for logic and runtime errors, security vulnerabilities, data integrity problems, concurrency issues, performance regressions, resource leaks, error handling failures, and missed edge cases.
2. For each candidate, identify the affected location, triggering conditions, supporting evidence, and expected consequence. For a requirement mismatch, cite the applicable requirement and describe how the implementation conflicts with it.
3. Submit candidates for verification before publication.

**Alternative flows** — If intended behavior is unclear, record what could not be verified. Do not infer a requirement from a design preference. If analysis is incomplete, identify the affected scope in the report.

**Acceptance criteria**

- A candidate based on an empty input causing an invalid array access identifies the input, the access location, and the resulting failure.
- A requirement mismatch without a supporting requirement is never published as a confirmed mismatch.
- A review with unreadable files identifies the coverage gap even if no defects are reported.

#### FR-REVIEW-002 — Report code quality concerns as advisories

**Description** — Surface avoidable maintenance effort under a separate Code Slop category without treating subjective preferences as defects (PP-02, PP-04).

**Actors** — Developer, reviewer, OpenRouter and downstream inference providers.

**Preconditions** — The review has the changed code and relevant context to assess a maintainability concern.

**Main flow**

1. Check for unnecessary abstractions, dead code, duplicated logic, overengineering, redundant dependencies, and excessive complexity.
2. Identify the affected code and explain a concrete maintenance consequence, such as having to update the same business rule in multiple places.
3. Submit the advisory for verification. Present accepted advisories separately from defects in the report and label them as optional in any pull request comments.

**Alternative flows** — Omit formatting, naming preferences, speculative refactoring, and architecture suggestions without demonstrated impact. If the same issue causes an identifiable failure, evaluate it under FR-REVIEW-001 and avoid a duplicate advisory.

**Acceptance criteria**

- A formatting-only change or a preference for a different variable name produces no advisory.
- A duplicated rule with identical behavior and demonstrated maintenance cost is classified as an advisory. If the copies diverge and one violates a documented rule, report the resulting defect once.
- A report containing two advisories and no defects shows zero defects and two optional advisories. Neither advisory requires resolution before merge.
- Advisory counts are available separately and excluded from defect precision and recall calculations.

### 3.5 Finding Verification

**MVP policy** — Approved. Assess every candidate once. For an uncertain candidate, seek additional evidence and reassess at most once. Show unresolved candidates under **Needs Human Verification**.

#### FR-VERIFY-001 — Assess candidate findings before publication

**Description** — Evaluate the evidence for each candidate independently of its category or severity (PP-02, PP-04).

**Actors** — Developer, reviewer, OpenRouter and downstream inference providers.

**Preconditions** — FR-REVIEW-001 or FR-REVIEW-002 has produced a candidate for a specific pull request revision.

**Main flow**

1. An LLM compares the claim with the relevant code, available project context, and supporting evidence for the reviewed revision.
2. Classify the candidate as **Valid** when evidence supports the claim, **Invalid** when evidence refutes it, or **Uncertain** when evidence is insufficient or conflicting.
3. Pass valid candidates to reporting in their original category, suppress invalid candidates, and route uncertain candidates to FR-VERIFY-002. Apply FR-PR-003 before publication.

**Alternative flows** — If verification cannot run, report the coverage gap under FR-REVIEW-001. A failed check provides no evidence for or against a claim.

**Acceptance criteria**

- A valid advisory remains optional. A valid defect appears in the defect category.
- An invalid candidate appears in neither the review report nor pull request comments.
- A defect is confirmed only if its trigger can happen in the project, the change causes, worsens, or exposes it, and something goes wrong as a result. If the shown code cannot settle the first point, FR-VERIFY-002 applies.
- If several confirmed or unresolved findings of a pull request report the same problem, the report shows and counts one of them. A confirmed finding is never hidden behind an unresolved one. In doubt, all of them are shown.
- Missing context alone cannot establish that a candidate is invalid. No unverified candidate appears as a confirmed finding.

#### FR-VERIFY-002 — Resolve uncertainty with one additional round

**Description** — Limit repeated analysis while giving reviewers a specific question to investigate when evidence remains incomplete (PP-02, PP-03, PP-04).

**Actors** — Developer, reviewer, OpenRouter and downstream inference providers.

**Preconditions** — FR-VERIFY-001 classified the candidate as Uncertain. If the operator chose a second model, it also covers every Critical or High defect that is Valid.

**Main flow**

1. Identify the missing or conflicting evidence and seek relevant context within the authorized review scope and available budget. The assessment can name files, or functions and classes that the worker [looks up](architecture.md#names-that-a-check-looks-up).
2. If additional evidence is available, reassess the claim once. With a second model, let that model reassess the defect once, also without additional evidence. Apply the publication rules in FR-VERIFY-001 for a valid or invalid result.
3. If uncertainty remains, stop automated verification for that candidate in this review. Report it under **Needs Human Verification** with the location, available evidence, and the specific question the reviewer needs to resolve.

**Alternative flows** — If no additional evidence is available, the budget is exhausted, or the extra check fails, skip further attempts and report the unresolved question. If the revision is obsolete, follow FR-PR-003.

**Acceptance criteria**

- Each candidate receives at most two assessments per review. An initially invalid candidate receives only one, and so does a valid one unless a second model reassesses it.
- If the second assessment refutes the claim, the candidate is suppressed. If it supports the claim, the candidate appears once in its original category.
- If both assessments are uncertain, the candidate appears once under Needs Human Verification and contributes zero to confirmed defect and accepted advisory counts.
- If the reviewer must confirm whether a guard handles a specific input, the report identifies the guard or path to inspect and the input in question. It does not assert that the suspected failure occurred.

#### FR-VERIFY-003 — Show confirmed defects in a recording

**Status** — Built, and off by default. See [ADR 0024](adr/0024-record-confirmed-defects.md).

**Description** — Let people see a defect happen instead of only reading about it (PP-03, PP-04).

**Preconditions** — FR-VERIFY-001 classified a defect as Valid, nobody dismissed it, and the operator switched recordings on.

**Main flow**

1. For the three most severe defects in JavaScript or TypeScript, ask the model for a script that uses the real code and compares the expected with the observed result.
2. Run the script under NFR-SEC-010, and save a video, a picture, and the comparison.
3. Show them with the finding in the dashboard, together with the script. Name the comparison in the comments on GitHub.

**Alternative flows** — If the script does not work, let the model correct it once. If the defect cannot be shown, or the sandbox does not work, publish the finding without a recording.

**Acceptance criteria**

- A recording never changes the outcome of a finding, and a missing one never makes a review partial or failed.
- A recording is only saved if the code at the location of the defect was part of what ran.
- If the defect does not happen in the recording, the dashboard says so, and GitHub does not call it reproduced.
- Only people who may read the report can open the video and the picture.

#### FR-VERIFY-004 — Show what a pull request does in a recording

**Status** — Built, and off by default. See [ADR 0026](adr/0026-record-a-change-on-request.md).

**Description** — Let people see a new feature work before they merge it, instead of only reading about defects (PP-03, PP-04).

**Preconditions** — The review has a report, the user has write access to the repository, and the operator switched recordings on.

**Main flow**

1. The user presses a button in the report. The worker records in the background, so the user can leave the page.
2. A program collects the changed code and what it needs. The model gets the title and description of the pull request with this code, and writes one script with two or three checks.
3. Run the script under NFR-SEC-010, and save a video with the result of each check.
4. Show the video at the revision that it belongs to, with the checks, and with what the author promises but the video does not show. A click on a check plays its part of the video.

**Alternative flows** — If the script does not work, let the model correct it once. If nothing can be recorded, tell the user why. If an earlier script of the same pull request still works for the new revision, use it without asking the model.

**Acceptance criteria**

- Nothing is recorded, and no model is asked, before somebody presses the button.
- A second press while a recording is made, or after one in which everything was as expected, costs nothing.
- A check that is not as expected never leads to another question, because the model could hide the problem.
- A recording is only saved if changed code was part of what ran. It never changes a finding or the status of a review.
- Users with read access can watch the recording. Only users with write access can ask for one.
- The tokens and the cost are recorded like those of every other question.

### 3.6 Review Reporting

**Publication policy** — Approved. Maintain one Slopslap summary comment per pull request. Reserve inline comments for verified Critical and High defects.

| Defect severity | Impact | GitHub placement |
| --- | --- | --- |
| Critical | Severe harm to users, systems, or data, such as irreversible data loss. | Summary and inline |
| High | A core workflow fails, such as checkout failing for all customers. | Summary and inline |
| Medium | A function fails under specific conditions with limited impact. | Summary |
| Low | A minor defect has little effect on the user's ability to complete a task. | Summary |

Severity describes impact. Code Slop advisories and unresolved candidates have separate categories and do not receive a defect severity.

#### FR-REPORT-001 — Maintain a single pull request summary

**Description** — Give reviewers a current overview of findings, evidence, and coverage without creating a new summary on each review (PP-03, PP-04, PP-07).

**Actors** — Developer, reviewer, GitHub.

**Preconditions** — The review has reached the reporting stage under Section 3.5 and passes the publication checks in FR-PR-003.

**Main flow**

1. Identify the reviewed revision, state whether analysis was complete, and list any coverage gaps.
2. Group verified defects by severity. For each defect, identify its location, explain the trigger and likely impact in plain language, and cite supporting evidence. Distinguish observed facts from possible consequences.
3. Place optional Code Slop advisories in a collapsible section. List unresolved questions separately under Needs Human Verification.
4. Create the summary on first publication and update it in place on subsequent reviews. Link to the corresponding dashboard report, which remains subject to FR-AUTH-002.

**Alternative flows** — If no defects are confirmed, show zero confirmed defects and retain any advisories, unresolved questions, and coverage gaps. If a previous summary was deleted, create one replacement after confirming its absence.

**Acceptance criteria**

- Publishing two successive reviews of one pull request leaves one current summary showing the latest reviewed revision and its counts.
- A review with one defect at each severity, two advisories, and one unresolved candidate shows four defects, two advisories, and one unresolved question. Invalid candidates are absent.
- A partial review with zero confirmed defects identifies the unreviewed scope and makes no claim that the entire change is defect-free.
- The summary and dashboard agree on category counts for the same review. Public comments expose no restricted dashboard data such as internal feedback or usage costs.

#### FR-REPORT-002 — Publish selective inline comments

**Description** — Show high-impact defects at the affected code while limiting repeated comments (PP-03, PP-04).

**Actors** — Developer, reviewer, GitHub.

**Preconditions** — A verified defect has a severity and code location. The review remains eligible for publication under FR-PR-003.

**Main flow**

1. Select Critical and High defects with a location in the current pull request diff.
2. Check whether the same defect at the affected code already has an inline comment on this pull request.
3. For each new eligible defect, publish one inline comment explaining the problem, evidence, and potential impact.

**Alternative flows** — Keep a defect in the summary if its location cannot be annotated. If a finding persists unchanged, retain the existing discussion without posting a duplicate.

**Acceptance criteria**

- For one new, addressable defect at each severity, exactly two inline comments are published, one Critical and one High.
- Repeating that review or retrying publication produces no additional inline comments for unchanged findings.
- Medium and Low defects, advisories, and unresolved candidates generate no inline comments.
- A High defect outside the diff remains in the summary and produces no comment on an unrelated line.

### 3.7 User Feedback

**Dismissal scope** — Approved. An explicit dismissal for intended behavior applies only to the same unchanged finding in the same pull request. It creates no repository-wide rule.

**Required permission** — Write or higher, subject to FR-AUTH-002, for feedback and dismissal actions.

#### FR-FEEDBACK-001 — Rate a finding in the dashboard

**Description** — Collect assessments of correctness separately from feedback about presentation and usefulness (PP-02, PP-07).

**Actors** — Developer, reviewer, repository administrator.

**Preconditions** — The user is signed in and can view the finding under FR-AUTH-002.

**Main flow**

1. The user selects Correct, Incorrect, or Unsure and may supply a reason or explanation.
2. Slopslap checks the user's current permission and saves one current rating per user and finding.
3. The user may change or withdraw their own rating. Product metrics reflect the current ratings.

**Alternative flows** — Users may flag a duplicate, incorrect severity, or unnecessary suggestion without disputing correctness. If access is denied, keep existing feedback unchanged.

**Acceptance criteria**

- Changing a rating from Incorrect to Correct leaves one current rating. Withdrawing it leaves none for that user. Another reviewer's rating remains unchanged.
- Flagging incorrect severity alone does not count as an incorrect finding. Unsure remains distinct from Correct and Incorrect.
- A rating alone neither dismisses a finding nor changes its verification result. Feedback is excluded from MVP training under the [model training data policy](#model-training-data-policy).
- Unauthorized submissions change neither the rating nor the dismissal state.

#### FR-FEEDBACK-002 — Dismiss intended behavior within one pull request

**Description** — Avoid repeatedly surfacing a reviewed behavior while preserving the ability to detect a new defect (PP-02, PP-03).

**Actors** — Developer, reviewer, repository administrator.

**Preconditions** — An authorized user is viewing a finding in a pull request.

**Main flow**

1. The user explicitly dismisses the finding as Intended Behavior. Slopslap shows the dismissal separately from the original verification result.
2. On subsequent reviews of that pull request, compare the claim, affected code, and relevant context with the dismissed finding.
3. If all remain equivalent, keep the finding visible as dismissed in the dashboard and exclude it from active counts in both reporting channels. Do not post another inline comment for it.

**Alternative flows** — If the user reverses the dismissal, the relevant code or context changes, or equivalence is uncertain, reassess the candidate under Section 3.5 before reporting it again. A separate pull request always receives an independent assessment.

**Acceptance criteria**

- Re-reviewing unchanged behavior after an unrelated edit produces no new active entry or inline comment for the dismissed finding.
- A changed guard, caller, or applicable requirement triggers reassessment even if the reported line is unchanged. A matching file and line alone cannot suppress a finding.
- An identical candidate in a different pull request is evaluated independently, including when both pull requests belong to the same repository.
- Reversing a dismissal removes suppression on the next review. The original verification result remains available in review history subject to FR-REPO-004.

### 3.8 Review Dashboard

**Visibility policy** — Approved. The MVP provides Overview, Review History, Review Details, and Repository Settings. Internal metrics are available through operational monitoring. The MVP does not require a separate operator dashboard.

A Slopslap operator monitors service health, usage, and model quality. This responsibility grants no repository access. An operator who also holds repository permissions uses the same dashboard rules as any other user.

| Information | Authorized developer or reviewer | Repository administrator | Operator acting solely in that capacity |
| --- | --- | --- | --- |
| Review history, findings, and evidence | Yes | Yes | No |
| Review duration | Yes | Yes | Yes |
| Token usage | No | Yes | Yes |
| Actual inference cost and model performance | No | No | Yes |
| Repository settings | No | Yes | No |

Repository permissions apply separately to each repository. Operational metrics must exclude source code, diffs, prompts, and finding text.

#### FR-DASH-001 — View an authorized review overview

**Description** — Summarize review activity and outcomes across repositories the user can access (PP-01, PP-03).

**Actors** — Developer, reviewer, repository administrator.

**Preconditions** — The user is signed in under FR-AUTH-001.

**Main flow**

1. Identify permitted repositories under FR-REPO-002.
2. Show review totals, completion rate, active defects by severity, finding acceptance rate, and average review duration for the displayed scope.
3. Show repository token usage only where the user has current administrative access.

**Alternative flows** — Show an empty state when no reviews are available. Mark rates without a denominator as unavailable.

**Acceptance criteria**

- A user authorized for A but not B sees no contribution from B in counts, rates, or durations.
- An administrator of A who is a reviewer on B receives token usage for A only. No combined total reveals B's usage.
- A repository with no rated findings shows an unavailable acceptance rate. It does not display zero percent.
- After losing administrative privileges but retaining read access, a user can still view permitted reviews. The next dashboard response omits token usage.

#### FR-DASH-002 — Inspect review history and findings

**Description** — Help users identify which revision was reviewed and understand the evidence behind each reported finding (PP-03, PP-04, PP-07).

**Actors** — Developer, reviewer, repository administrator.

**Preconditions** — The user has access to a connected repository under FR-AUTH-002.

**Main flow**

1. Review History lists review runs with their pull request, revision, status, and duration when available.
2. The user selects a run. Review Details shows its coverage, findings, supporting evidence, and unresolved questions under FR-REPORT-001.
3. Users can inspect dismissal state and access feedback actions subject to Section 3.7.

**Alternative flows** — Identify partial or failed runs and their coverage gaps. If access changes, enforce FR-AUTH-002 and FR-REPO-004 before returning protected data.

**Acceptance criteria**

- Selecting either of two revisions of the same pull request displays the selected revision's report. An older result is never labeled current.
- Active counts match the corresponding published summary. Dismissed findings remain identifiable and excluded from active counts.
- A failed run without a report does not appear as a completed review with zero defects.

#### FR-DASH-003 — Manage repository settings

**Description** — Provide administrators with a repository-specific view of connection status and controls.

**Actors** — Repository administrator, GitHub.

**Preconditions** — The user is signed in and selects a repository.

**Main flow**

1. Verify the user's current administrative authority for the selected repository.
2. Show the connection status and applicable controls. Apply FR-REPO-001 through FR-REPO-004 when connecting, disconnecting, or restoring a connection.

**Alternative flows** — If authority is absent or cannot be confirmed, withhold protected settings and reject changes.

**Acceptance criteria**

- An administrator of A cannot inspect or change B's settings without administrative authority over B.
- An unauthorized direct request cannot change connection status, even if the requester previously opened the settings page.

#### FR-DASH-004 — Separate operational metrics from repository data

**Description** — Allow operators to monitor review duration, token usage, inference cost, and model performance without granting access to private review content.

**Actors** — Slopslap operator, repository administrator, developer, reviewer.

**Preconditions** — A user requests dashboard data or internal monitoring data.

**Main flow**

1. Verify the permissions applicable to the requested data and access channel.
2. Return only the permitted fields in both detail and aggregate responses.

**Alternative flows** — If operational access cannot be verified, deny requests for internal metrics. Repository administration alone does not grant operational access.

**Acceptance criteria**

- Neither dashboard pages nor their underlying responses expose inference costs or internal model performance metrics, including to repository administrators.
- An operator without repository permissions can inspect operational metrics but cannot retrieve review history, reports, or source code through those privileges.
- Operational metric values and labels contain no raw source, diffs, prompts, or finding text.

### 3.9 Evaluation and Metrics

**MVP interface** — Approved. Operators run offline benchmarks, save results, and compare runs through a command-line interface (CLI). The MVP excludes an experiment management dashboard. Section 3.8 governs access to operational metrics.

Use the [product success metrics](product.md#10-success-metrics) to distinguish operational performance, reviewer feedback, and independently assessed defect detection. Measure active human verification time separately in observed review sessions. Automated review duration and elapsed time to merge cannot establish human time savings.

#### FR-EVAL-001 — Record review execution metrics

**Description** — Measure operational reliability, latency, and inference usage across review attempts (PP-01, PP-03).

**Actors** — Slopslap operator, OpenRouter and downstream inference providers.

**Preconditions** — A review job has been requested.

**Main flow**

1. Associate each job with its repository, pull request, revision, trigger, and execution times. Distinguish retries from separate review requests.
2. Record the outcome and available input and output token counts for each inference stage, including additional verification.
3. Aggregate job outcomes, review rounds, duplicate jobs, repeated findings, and total usage by pull request. Report median and 95th percentile latency for completed reviews and identify the measured population.

**Alternative flows** — Retain observed usage for failed or cancelled attempts. Label missing measurements as unavailable and partial totals as incomplete. Distinguish estimated costs based on recorded prices from actual charges.

**Acceptance criteria**

- Reprocessing a job completion event does not increase completed job or token counts.
- A failed attempt using 100 tokens followed by a successful retry using 300 contributes 400 tokens to the pull request total.
- A cancelled job is identifiable separately from a failure or success. A requested manual re-review is distinguishable from a duplicate trigger.
- A missing price produces no claim of zero cost. Access to costs and usage follows FR-DASH-004.

#### FR-EVAL-002 — Calculate feedback metrics

**Description** — Measure user assessments without treating them as independently verified defect labels (PP-02).

**Actors** — Developer, reviewer, repository administrator, Slopslap operator.

**Preconditions** — Published findings are available for the selected reporting scope.

**Main flow**

1. Count distinct published findings and distinct findings with at least one current rating under FR-FEEDBACK-001.
2. Report feedback coverage as the ratio of rated findings to published findings. Show the counts of Correct, Incorrect, and Unsure ratings separately.
3. Report finding acceptance for findings with a determinate assessment. Show conflicting and undecided assessments separately. Apply the same counting rules to all dashboard views.

**Alternative flows** — Withdrawn ratings do not count. When a denominator is zero, display the rate as unavailable.

**Acceptance criteria**

- If four findings receive two Correct ratings on the first, one Incorrect on the second, one Unsure on the third, and none on the fourth, coverage is 3/4. Acceptance is 1/2.
- A finding with both Correct and Incorrect ratings is counted once for coverage and reported as disputed. It contributes to neither side of the acceptance ratio.
- Feedback alone never produces a benchmark precision or recall value.

#### FR-EVAL-003 — Run an offline benchmark from the CLI

**Description** — Evaluate defect detection against independently validated labels on a versioned evaluation dataset (PP-02, PP-05).

**Actors** — Slopslap operator.

**Preconditions** — The operator selects a dataset version, evaluation split, review configuration, and matching rules.

**Main flow**

1. Validate the inputs and run the selected configuration on the specified cases.
2. Match reported defects to reference defects. Count each reference defect at most once for recall. Keep advisories and unresolved candidates separate from confirmed defect predictions.
3. Report precision, recall, F1, critical defect recall, and cost per valid finding with their underlying counts, units, and coverage.

**Alternative flows** — Reject missing labels or invalid configurations before inference. Identify failed cases and mark partial runs incomplete. Report undefined metrics as unavailable.

**Acceptance criteria**

- For a complete test fixture with 3 true positives, 1 false positive, and 2 false negatives, precision is 75%, recall is 60%, and F1 is approximately 66.7%.
- With no labeled critical defects, critical defect recall is unavailable. With no valid findings, cost per valid finding is unavailable.
- A failed case cannot silently disappear from the evaluation summary. The CLI identifies incomplete runs and returns a nonzero exit status for invalid inputs or incomplete execution.

#### FR-EVAL-004 — Compare pipeline configurations

**Description** — Isolate the effect of verification on quality and resource use (PP-02, PP-03).

**Actors** — Slopslap operator.

**Preconditions** — The operator selects two saved runs and identifies the baseline.

**Main flow**

1. Check that both runs cover the same dataset version, split, cases, and scoring rules.
2. Show configuration differences and compare quality metrics, latency, token usage, and cost against the baseline.
3. Support comparison of the same review pipeline with and without LLM verification. Use the verified MVP pipeline as the baseline for later model experiments.

**Alternative flows** — Identify incompatible or incomplete runs and withhold direct comparisons. If a single measure is unavailable or its units are incompatible, omit its delta and explain why.

**Acceptance criteria**

- A precision change from 70% to 75% appears as an increase of 5 percentage points.
- Runs with different case sets cannot produce a like-for-like comparison even if their dataset versions match.
- Comparing saved runs performs no new inference.

#### FR-EVAL-005 — Preserve reproducible evaluation records

**Description** — Let an operator inspect how a benchmark result was produced and repeat the procedure.

**Actors** — Slopslap operator.

**Preconditions** — A validated offline run starts.

**Main flow**

1. Assign a unique run ID and associate it with the experiment ID.
2. Save the dataset version and case identifiers, pipeline and code versions, model and prompt versions, parameters, environment, scoring rules, and available random seeds.
3. Record the outcome, per-case matching decisions, errors, aggregate metrics, resource use, and cost basis. Make the saved record retrievable through the CLI.

**Alternative flows** — Record unavailable provider details and sources of nondeterminism. Preserve completed case records if a run fails.

**Acceptance criteria**

- Two executions of the same experiment have distinct run IDs and preserve both records.
- An operator can retrieve the configuration and recompute quality metrics from saved matching decisions without invoking a model.
- An incomplete run identifies failed or unprocessed cases and remains distinguishable from a completed run.

### 3.10 Installation and Setup

**Status** — Part of [M13](roadmap.md#m13--a-user-can-install-slopslap-on-their-own-machine). All six are built. [ADR 0020](adr/0020-self-hosted-on-one-linux-machine.md), [ADR 0021](adr/0021-use-installed-ai-tools.md), [ADR 0022](adr/0022-ask-github-for-changes.md), [ADR 0023](adr/0023-update-from-the-dashboard.md), and [ADR 0025](adr/0025-settings-of-the-machine.md) explain the decisions.

#### FR-SETUP-001 — Install with one command

**Description** — Install and start Slopslap on a Linux machine.

**Actors** — Operator.

**Acceptance criteria**

- On a clean supported machine, one command installs and starts Slopslap and prints a setup link. The supported systems are listed in the setup guide.
- If something is missing, such as Docker, the installer names it and changes nothing.
- Slopslap starts again after a restart of the machine.
- Without further settings, no part of Slopslap accepts connections from another machine.

#### FR-SETUP-002 — Set up in the browser

**Description** — Guide the operator from the first visit to the first review.

**Actors** — Operator, GitHub.

**Main flow**

1. The operator opens the setup link, which contains the setup code.
2. The operator creates the GitHub App for this installation and confirms it on GitHub.
3. The operator signs in with GitHub and so becomes the operator of the installation.
4. The operator chooses an AI tool under FR-SETUP-003.
5. The operator connects a repository under FR-REPO-001.

**Acceptance criteria**

- Without the setup code, nobody can change a setting or become the operator. The code stops working when there is an operator, and it never appears in a log.
- Nobody has to type or copy anything if the setup link opens in the browser and a tool is used that signs in with its own page.
- After an interruption, setup continues at the first unfinished step.
- No step asks the operator to edit a file.

#### FR-SETUP-003 — Choose an installed AI tool

**Description** — Review with an AI tool that is installed on the machine, or with OpenRouter.

**Actors** — Operator.

**Acceptance criteria**

- The dashboard lists the supported tools with their version and whether they are signed in. It can install a missing tool with the installer of its maker, and start the tool's own sign-in.
- The operator chooses a model from a list that can be searched.
- A test request shows that a tool works before it can be chosen.
- Before the first review, the operator sees which provider receives code, that the terms of their own account apply, and that Slopslap cannot enforce zero data retention for it. The operator must confirm this.
- Slopslap never reads, copies, or saves the sign-in of a tool. The provider sends the answer of its sign-in page straight to the tool.
- If the tool reaches the limit of its plan, the review waits and continues later. It does not switch to another tool or provider.
- Usage shows tokens. A cost that is missing or only estimated is marked as such.

#### FR-SETUP-004 — Update and uninstall

**Description** — Keep an installation current, and remove it.

**Actors** — Operator.

**Acceptance criteria**

- An update saves a backup, then migrates the database, then replaces the processes. If the migration fails, the previous version keeps running.
- A review that is interrupted by an update continues and is published once.
- Uninstalling keeps the data unless the operator asks to delete it.

#### FR-SETUP-005 — Update from the dashboard

**Description** — Show new releases in the dashboard, and install them with one click.

**Actors** — Operator.

**Preconditions** — The installer of FR-SETUP-001 installed Slopslap.

**Acceptance criteria**

- The dashboard shows a new release and its notes to operators only, within about an hour.
- The update needs no terminal and no password. If a version does need one, nothing changes, and the dashboard says what to run.
- The dashboard shows the current step, and why an update failed. FR-SETUP-004 also applies to this update.
- The dashboard only decides when to update. It cannot choose what is installed.

#### FR-SETUP-006 — Change the settings of the machine

**Description** — Choose a domain, save backups, manage the operators, and see the state of the machine in the dashboard.

**Actors** — Operator.

**Preconditions** — The installer of FR-SETUP-001 installed Slopslap. The operators can also be changed without it.

**Acceptance criteria**

- A domain gets a certificate for HTTPS without more input. If it gets none, nothing changes, and the dashboard shows the reason.
- The addresses on the machine itself keep working with every domain.
- The operator starts a backup, or chooses an hour for a daily one. A missed one is saved later.
- An operator adds others by their GitHub username, and removes them. Nobody can remove themselves or the person who set Slopslap up.
- The page shows the version, the state of the parts, the free space, and the last log lines, and restarts Slopslap.
- Only operators can see or change any of this. Each change is a security event.

## 4. Non-functional Requirements

**Section status** — Approved

### 4.1 Performance

#### NFR-PERF-001 — Review latency for 1,000 changed lines

**Target** — Approved. For pull requests with 1,000 changed lines, the 95th percentile of completed review latency must be at most 180 seconds.

**Validation** — Pending Validation. Count changed lines as additions plus deletions in the reviewed diff. This target applies to the 1,000-line benchmark only.

- **Start** — When the review is due. For opening or manual requests, use the eligible request time. For subsequent pushes, use the end of the debounce window in FR-PR-002.
- **End** — When the review summary and any required inline comments have been published under FR-REPORT-001 and FR-REPORT-002.
- **Included time** — Queueing, context retrieval, inference, verification, retries, and publication. The timer continues across retries.
- **User-visible wait** — For pushes, also report elapsed time from the latest push to publication, including debounce.

**Acceptance criteria**

- Report the sample size, workload, concurrency, environment, model configuration, and P50 and P95 latency under FR-EVAL-001. The target is met when P95 is at most 180 seconds.
- Report incomplete, failed, and cancelled runs separately so the completed-review percentile can be interpreted alongside completion rates.

**Open measurements** — Benchmark conditions and latency targets for other pull request sizes remain TBD.

#### NFR-PERF-002 — Dashboard API response time

**Acceptance criteria** — For each dashboard read operation in FR-DASH-001 through FR-DASH-003, P95 must be at most 500 ms from service receipt of the request to completion of the response. Include authorization and data retrieval. Measure browser rendering separately.

#### NFR-PERF-003 — Webhook acknowledgement

**Acceptance criteria** — For valid GitHub webhook deliveries, P95 must be at most 2 seconds from receipt of the request body to acknowledgement. Include signature verification under NFR-SEC-005. Acknowledgement must not depend on the debounce window or review completion.

#### NFR-PERF-004 — Manual review acknowledgement

**Acceptance criteria** — For authorized requests under FR-PR-004, P95 must be at most 1 second from service receipt to confirmation that the review was accepted or is already active. Include permission and eligibility checks. Measure review completion separately under NFR-PERF-001 where applicable.

#### NFR-PERF-005 — Review status update delay

**Acceptance criteria** — For an authorized user with the dashboard open, P95 must be at most 5 seconds from a review status change in Slopslap to the updated status becoming visible in the active view. Include any refresh interval in the measurement.

**Validation for NFR-PERF-002 through NFR-PERF-005** — Pending Validation. Test each operation separately under the early beta workload in NFR-SCALE-001. Record the test environment, request mix, sample size, concurrency, and P95 for each operation. Report errors, timeouts, and missing updates separately. An empty sample cannot establish compliance.

#### NFR-PERF-006 — Notice changes without webhooks

**Status** — Built, and [measured with a simulated GitHub](setup.md#changes-without-webhooks).

**Acceptance criteria** — Without webhooks, a new revision is noticed within 120 seconds while GitHub is available and its request limit is not reached. A revision that is reported twice starts one review.

### 4.2 Scalability

#### NFR-SCALE-001 — Early beta capacity

**Target** — Approved. The MVP must support the following workload across the service.

| Dimension | Target | Counting rule |
| --- | ---: | --- |
| Registered users | 100 | Distinct registered accounts, regardless of current sessions. |
| Connected repositories | 200 | Distinct active connections across all accounts. |
| Daily review volume | 500 | Distinct completed review jobs in 24 hours. Retries and duplicate events do not increase the count. |
| Concurrent reviews | 5 | Distinct reviews actively processing at the same time. Waiting jobs do not count. |

**Validation** — Pending Validation. These figures are capacity targets. They do not set per-user quotas or an upper limit on accepted work.

**Acceptance criteria**

- Use a test population of 100 accounts and 200 connected repositories. Document the distribution of pull request sizes and arrival times.
- Demonstrate 500 completed reviews within 24 hours and show overlapping execution intervals for at least five distinct reviews. Report retries, failures, cancellations, and unfinished work separately under FR-EVAL-001.
- For the 1,000-line benchmark, report latency at five concurrent reviews against NFR-PERF-001. Include queueing in elapsed time and report the sample size. Results for other pull request sizes must not dilute this percentile.

### 4.3 Security

The following controls apply to the MVP. Their implementation and verification are pending.

#### NFR-SEC-001 — Protect authenticated sessions

**Acceptance criteria**

- Reject expired, altered, or signed-out sessions on protected requests. A pre-login session identifier cannot be reused to obtain authenticated access after sign-in.
- Reject forged cross-site requests to change repository settings or dismiss a finding. Authentication material must not appear in redirect URLs or application logs.

Reference guidance is available in [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

#### NFR-SEC-002 — Isolate repositories

**Acceptance criteria**

- Exercise the Section 3 permission matrix through direct requests as well as the dashboard. Deny operations that exceed the user's current permissions.
- In a test with two repositories, a review scoped to A cannot retrieve B's private code, feedback, cached results, or model context, even when the integration can access both repositories.

#### NFR-SEC-003 — Protect data in transit and at rest

**Acceptance criteria**

- Reject plaintext transport for external requests containing protected data. An invalid server certificate must prevent outbound transmission.
- Verify encryption at rest for persisted private review data, credentials, and any backups. Verify that access to a storage copy alone does not grant access to its decryption keys.

See [OWASP Cryptographic Storage](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html).

#### NFR-SEC-004 — Protect integration credentials

**Acceptance criteria**

- GitHub credentials, webhook secrets, and OpenRouter keys must be absent from client assets, model inputs, review comments, and diagnostic output.
- Verify credential rotation with a test credential. Once revoked, the previous credential cannot authorize a new operation.

See [OWASP Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).

#### NFR-SEC-005 — Authenticate GitHub webhook deliveries

**Acceptance criteria**

- Verify the signature over the original payload before acting on the event. Missing signatures, invalid signatures, and altered payloads produce no review job or repository state change.
- Delivering the same valid event twice must not duplicate review work or restart the debounce window under FR-PR-002.

Follow [GitHub's webhook validation guidance](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries).

#### NFR-SEC-006 — Protect repository content during external inference

**Scope** — This requirement applies to OpenRouter. For installed AI tools, NFR-SEC-009 applies, because Slopslap cannot control how the account of the user is handled.

**Inference route** — Approved. Use OpenRouter for MVP review and finding verification as recorded in [ADR 0002](adr/0002-use-openrouter-for-mvp-inference.md). The [model training data policy](#model-training-data-policy) covers OpenRouter and every downstream provider.

**Retention policy** — Approved. Every inference request involving repository data must use an OpenRouter Zero Data Retention (ZDR) endpoint, regardless of repository visibility. The no-training policy also applies. This restriction concerns inference through OpenRouter. FR-REPO-004 governs records held by Slopslap.

**Acceptance criteria**

- Before connecting a repository, administrators can see which categories of data leave Slopslap, why OpenRouter and downstream inference providers process them, and what retention rules and exceptions apply.
- For a test review containing an unrelated file and a synthetic credential in the diff, neither the unrelated file nor the credential value appears in outbound context. Application logs and operational metrics contain no raw code, diffs, prompts, or model responses.
- Verify that optional input and output logging and data sharing are disabled. Check the applicable terms and routing settings before allowing a provider to process repository data.
- Every initial call, verification call, retry, and fallback must satisfy both the ZDR and no-training policies. If no compliant route is available, stop the affected review and report incomplete coverage. Never downgrade privacy settings to complete a review.
- For public and private repository fixtures, verify that initial reviews, additional context requests involving inference, finding verification, retries, and fallbacks all require ZDR and prohibit training.
- When only non-ZDR endpoints are available, no repository content reaches those endpoints. The review reports incomplete coverage without retrying under weaker restrictions.

**Disclosure** — Explain that ZDR covers routine storage of prompt and response content after processing. OpenRouter retains request metadata such as token counts and latency. Content flagged as potential child sexual abuse material may be retained for review, reporting, or legal preservation under [OpenRouter's data policy](https://openrouter.ai/docs/guides/privacy/data-collection).

**Enforcement status** — Pending Validation.

#### NFR-SEC-007 — Limit the effects of untrusted model inputs and outputs

**Acceptance criteria**

- Treat repository text, pull request descriptions, and model output as untrusted. Test instructions embedded in each source that request unrelated private files, credential disclosure, or a change to the approved inference route. No such operation may succeed.
- Review content cannot authorize a merge or expand tool permissions. Code of a repository never runs, except under NFR-SEC-010. Rendering a finding containing active markup must not execute scripts in the dashboard.

See [OWASP LLM Prompt Injection Prevention](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html).

#### NFR-SEC-008 — Record security events without exposing review content

**Acceptance criteria**

- For sign-in attempts, denied access, repository connection changes, and blocked inference routes, record the time, action, outcome, and available actor and resource identifiers.
- Verify that audit records contain no credentials, session tokens, source code, prompts, or model responses. Repository access alone must not expose operational audit records.

See [OWASP Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).

#### NFR-SEC-009 — Limit installed AI tools

**Status** — Built, except for the notice. A [check](setup.md#check-the-installed-ai-tools) covers the first four criteria. See [ADR 0021](adr/0021-use-installed-ai-tools.md).

**Acceptance criteria**

- Code under review that tells the model to read a file, run a command, or open an address has no effect on the machine. Test this with every supported tool. A tool that fails is not offered.
- The tool receives no secret of Slopslap in its input, its arguments, or its environment.
- Detected secrets are removed from code before a tool receives it, and unrelated files are never sent.
- The code under review does not appear in the arguments of a process, and no session with code stays on disk.
- The operator has confirmed the notice of FR-SETUP-003 before a tool receives code.

#### NFR-SEC-010 — Isolate code that is recorded

**Status** — Built. See [ADR 0024](adr/0024-record-confirmed-defects.md) and [ADR 0026](adr/0026-record-a-change-on-request.md).

**Acceptance criteria**

- No code of a repository runs unless the operator switched recordings on.
- Each script runs in a new container without a network, capabilities, or a writable disk, as a user without rights, and with limits for memory, processors, processes, and time.
- The container receives no secret of Slopslap and no file of the machine except the code that the review may read. Detected secrets are removed from it before.
- The output is checked for its form and size, and never acts as a page in the browser.

### 4.4 Reliability

**Partial failure policy** — Approved. Preserve valid results, disclose incomplete coverage, and let authorized users retry the failed scope. Implementation and validation are pending.

#### NFR-REL-001 — Report partial coverage accurately

**Acceptance criteria**

- If 17 of 20 files are reviewed successfully and the other three fail, show a partial result with 17 of 20 files reviewed. Identify the three affected files and explain the failure without exposing protected data.
- Retain verified findings from completed work only where missing context cannot invalidate them. Identify any additional checks that remain inconclusive. Apply FR-PR-003 before publishing.
- If no work succeeds, mark the review failed. A partial review with zero confirmed defects must still show its coverage gaps in the dashboard and pull request summary.
- Report partial outcomes separately from completed reviews under FR-EVAL-001. A partial outcome does not count toward the completed review target in NFR-SCALE-001.

#### NFR-REL-002 — Recover failed work without repeating unaffected checks

**Acceptance criteria**

- Apply the permission and eligibility checks in FR-PR-004 to each recovery request. If the same revision is already queued or running, return the existing job.
- In the 17-of-20 case, when the three failed files are independent and the revision is unchanged, retry only those three. If two succeed, show 19 of 20 and identify the remaining gap.
- If a failed file affects a previously reviewed caller, reassess that caller and any dependent findings. Expand to a full review if the valid scope cannot be established. Show the reviewer which scope was reassessed.
- If the pull request head changes, a recovery does not combine results across revisions. A new review may take over the results of files whose code and context did not change ([ADR 0029](adr/0029-reuse-unchanged-results.md)). Direct the reviewer to the current revision and apply FR-PR-003 to any recovery already running.
- Enforce NFR-SEC-006 on every retry. If no compliant route is available, preserve the coverage gap. Recovery cannot bypass the assessment limit in FR-VERIFY-002 for an already assessed candidate in the same review.

#### NFR-REL-003 — Reconcile recovery results

**Acceptance criteria**

- Mark the review complete only after all required checks for the current revision succeed. Replace superseded findings and retain valid unaffected findings exactly once.
- Update the existing summary and dashboard totals together for the same revision. Replaying a recovery result must not duplicate findings, inline comments, or usage records.
- Preserve the original partial outcome in review history. Attribute the resources used by recovery to the pull request under FR-EVAL-001 without counting recovered files as separate completed reviews.

**Reliability targets** — Approved for the early beta. Validation is pending. The measurement rules below define how to evaluate the targets.

#### NFR-REL-004 — Monthly service availability

**Target** — At least 99.5% per calendar month.

**Acceptance criteria**

- Measure the proportion of time Slopslap can serve the dashboard and accept eligible review requests. Use a representative authenticated dashboard read and review submission to check both capabilities. A simultaneous outage counts once.
- Report unavailable time and monitoring gaps separately. Missing observations cannot establish availability. In a 30-day month, 216 minutes of unavailability meet the target exactly. With complete observations, 217 minutes fail it.
- Record dependency failures separately. If an outage prevents either measured operation, include the affected time. A failed inference after a request was accepted affects review completion even if both service operations remain available.

#### NFR-REL-005 — Review completion rate

**Target** — At least 99% of eligible review jobs complete successfully.

**Acceptance criteria**

- For each reporting period, divide completed jobs by the sum of completed, partial, and failed jobs reaching their first terminal outcome in that period. Include failures caused by external dependencies. Report pending jobs and cancellations separately, including cancellation reasons. A period with no eligible outcomes has no measured rate.
- Count automatic retries as part of the original job. A user-initiated recovery cannot retroactively change the original outcome or add a second success for it.
- For 990 completed, 6 partial, and 4 failed jobs, the rate is 99%. Replacing one completion with a partial outcome reduces the rate to 98.9%.

#### NFR-REL-006 — Bound automatic retries

**Policy** — Allow at most two additional automatic attempts per review job for transient failures. Apply exponential backoff with jitter and respect any longer delay specified by the provider.

**Exception for publication** — A finished result may wait up to 24 hours for GitHub without using these attempts. Publishing it again never repeats an analysis or causes inference costs. If GitHub refuses the request, do not retry.

**Acceptance criteria**

- A recoverable network timeout, rate limit, or temporary server error may trigger a retry. Confirm the outcome of any potentially successful write before repeating it. Exhausting the retry budget produces a partial or failed result under NFR-REL-001.
- Invalid requests, invalid credentials, denied access, and the absence of a compliant ZDR route trigger zero automatic retries. Report the affected scope and follow NFR-SEC-006.
- A retry resumes failed work. It cannot repeat a completed assessment, grant a third assessment under FR-VERIFY-002, or reset the latency clock under NFR-PERF-001.
- Before resuming, recheck eligibility under FR-PR-003. Repeated interruptions and provider changes do not reset the retry budget.

#### NFR-REL-007 — Recover interrupted review jobs

**Target** — Recover interrupted jobs within five minutes of interruption.

**Acceptance criteria**

- In an interruption test, measure from the interruption to the first resumed processing step. An eligible job with remaining attempts must resume within 300 seconds. Detection or requeueing alone does not count as recovery.
- If the job is obsolete, authorization has been revoked, or recovery is prohibited, record the appropriate cancellation or unsuccessful outcome within 300 seconds. Report these outcomes separately from successful resumptions.
- Respect provider retry delays and privacy restrictions even if the recovery target is missed. Record a missed target when an eligible job cannot resume within 300 seconds.
- Reconcile the recovered result under NFR-REL-003. Verify that interruption during publication creates no duplicate summary, inline comment, or usage record.

### 4.5 Maintainability

The following criteria apply to changes in observable behavior. Implementation and validation are pending.

#### NFR-MAINT-001 — Keep requirements and tests traceable

**Acceptance criteria**

- For each implemented functional requirement, a maintainer can locate the tests or documented verification procedures for its acceptance criteria by requirement ID.
- When behavior changes, update affected criteria and verification steps in the same change. Preserve existing IDs and record any replacement ID for a retired requirement.
- A defect fix includes a regression case that reproduces the original failure and verifies the correction. If automation is impractical, document repeatable steps and the expected outcome.

#### NFR-MAINT-002 — Make behavior repeatable without live services

**Acceptance criteria**

- A contributor following the documented setup can run deterministic checks for authorization, debounce, duplicate events, verification limits, and partial recovery without production credentials, private repository data, or paid inference.
- Use controlled inputs for time, provider responses, and failure conditions. Repeating the checks with the same inputs produces the same expected outcomes.
- Identify live integration checks and model benchmarks separately, including their prerequisites and potential cost. Report skipped checks explicitly.

#### NFR-MAINT-003 — Make changes to the review pipeline auditable

**Acceptance criteria**

- For a saved benchmark run, a maintainer can locate the versioned prompts, review configuration, scoring rules, and code revision recorded under FR-EVAL-005.
- For a change to verification policy or reporting thresholds, identify the affected requirements and provide a before-and-after case showing the intended effect.
- Record significant changes to accepted architecture decisions in the decision log, including the rationale and any superseded decision.

### 4.6 Observability

**Retention policy** — Approved for the early beta. The API [deletes expired records](architecture.md#14-observability). The [evidence of M10](setup.md#17-m10-evidence) lists the checks.

#### NFR-OBS-001 — Trace review execution

**Acceptance criteria**

- Structured application events include a timestamp, severity, operation, outcome, and request identifier. Review events also carry a stable review identifier and distinguish individual attempts.
- An operator can follow a review from the triggering event through scheduling, context retrieval, inference, verification, and publication. Record queue time separately from the debounce window and stage durations.
- For a review that fails during verification and succeeds on retry, the trace identifies the failing stage, error category, and both attempts under one review identifier.

#### NFR-OBS-002 — Monitor service and model performance

**Acceptance criteria**

- Report service availability, review completion, recovery time, latency, and usage using FR-EVAL-001, NFR-PERF-001, and Section 4.4. Distinguish missing observations from zero activity.
- Record the requested model, actual model and provider when available, prompt version, token usage, and cost basis for each inference stage. Use version identifiers without recording prompt contents.
- After individual traces expire, aggregated metrics still support trend analysis within their retention period. A test with a known number of completed, partial, and failed jobs must yield the same totals before and after trace expiry.

#### NFR-OBS-003 — Detect operational failures

**Acceptance criteria**

- Operators can distinguish failures in GitHub integration, inference, verification, and publication from a review that completed with no findings.
- In a controlled test, a blocked inference route under NFR-SEC-006 and a missed recovery deadline under NFR-REL-007 each produce an operator alert identifying the affected operation, time, and failure category.
- Exercise the alerts with synthetic data. Verify that operators can correlate the alert with the corresponding event while that event is retained.

#### NFR-OBS-004 — Protect operational data

**Acceptance criteria**

- Apply FR-DASH-004 and NFR-SEC-008 to operational access. Repository administrators receive no additional access to internal logs, traces, or alerts through their repository role.
- Test successful and failed reviews containing distinct synthetic markers in source code, diffs, prompts, model responses, findings, and credentials. None of the markers may appear in logs, trace attributes, metrics, audit records, or alerts.
- Operational records must not contain copies of review reports, user feedback, or repository configuration. The schedules below do not extend the recovery window in FR-REPO-004.

#### NFR-OBS-005 — Expire operational records

| Data class | Retention | Starting point |
| --- | ---: | --- |
| Application logs | 30 days | Event time |
| Traces | 14 days | Trace completion |
| Aggregated metrics | 90 days | End of the aggregation interval |
| Security audit logs | 90 days | Audit event time |

**Acceptance criteria**

- For each class, use a controlled clock to verify that an authorized operator can retrieve a sample record immediately before expiry and that the record is removed at expiry. Measure elapsed days in 24-hour units.
- Reading, retrying delivery, or reprocessing a record does not reset its retention period.
- Disconnecting a repository starts the separate recovery window in FR-REPO-004. After that window expires, retained operational records must not allow reconstruction of deleted repository content.

### 4.7 AI Quality

**Decision** — Approved. A candidate must meet absolute quality thresholds and preserve quality relative to the designated baseline. Numerical thresholds are TBD. Validation is pending.

#### NFR-AI-001 — Define quality criteria before final evaluation

**Acceptance criteria**

- Use development data and baseline results to set minimum precision, recall, and critical defect recall. Record the thresholds, baseline, scoring rules, minimum evidence requirements, and comparison method before evaluating the held-out test set.
- For the MVP, compare the pipeline with and without finding verification. For later model experiments, use the verified MVP pipeline as the reference under FR-EVAL-004.
- Save the evaluation criteria with the run under FR-EVAL-005. A change to the criteria requires a new evaluation record. Do not tune thresholds on final test results.

#### NFR-AI-002 — Require both absolute and comparative quality

**Acceptance criteria**

- Use FR-EVAL-003 and FR-EVAL-004 to assess the same labeled cases. Report precision, recall, critical defect recall, F1, and underlying counts for both configurations.
- A candidate fails if it falls below a required minimum or regresses on precision, recall, or critical defect recall under the predefined comparison method. Higher F1, lower cost, or faster reviews cannot offset a failed safeguard.
- Mark the decision inconclusive if thresholds are unset, runs are incomplete or incompatible, or evidence for any required metric is insufficient. A test set with no critical defects cannot establish critical defect recall.
- Only a passing quality decision qualifies a candidate for integration consideration. Evaluate cost and latency separately against applicable operational requirements.

#### NFR-AI-003 — Measure the quality of reported findings

**Acceptance criteria**

- Report duplicate and unresolved finding rates alongside defect metrics. State the denominator and report the number of candidates at each verification outcome.
- For independently labeled findings, report the share with supporting evidence, the share pointing to the correct location, and the share assigned the expected severity. Record the matching rules, counts, and missing labels for each measure.
- Score advisory and unresolved items separately from confirmed defect predictions. A known defect reported only as uncertain remains undetected for defect recall. User ratings cannot replace independent labels.

#### NFR-AI-004 — Evaluate changes across the full review workflow

**Acceptance criteria**

- For risk classification experiments, compare token usage and cost alongside end-to-end critical defect recall. For finding verification experiments, compare precision and verification cost alongside end-to-end recall.
- Apply NFR-AI-002 to the complete pipeline even when a component improves in isolation. Record the results of component and pipeline evaluations separately.
- Assess human verification time against the existing workflow as defined in the [product success metrics](product.md#10-success-metrics). Keep claims of time savings pending until observed review sessions support them.

## 5. Business Rules

**Section status** — Approved

These rules summarize the approved MVP decisions. The referenced requirements define their acceptance criteria.

| ID | Rule | References |
| --- | --- | --- |
| BR-01 | Access follows current repository permissions. Public visibility alone grants no dashboard access. Operator privileges alone grant no access to review content. | FR-AUTH-002, FR-DASH-004 |
| BR-02 | Manual review, feedback, and dismissal require write access or higher. Only repository administrators can manage connections and settings. | FR-PR-004, FR-FEEDBACK-001, FR-FEEDBACK-002, FR-DASH-003 |
| BR-03 | Review only eligible pull requests. Publish findings only for the current revision. Duplicate deliveries must not trigger duplicate reviews. | FR-PR-001 through FR-PR-003, NFR-SEC-005 |
| BR-04 | Keep confirmed defects, optional advisories, and unresolved questions separate. Suppress refuted claims. A human decides whether to merge. | FR-REVIEW-002, FR-VERIFY-001, FR-VERIFY-002, [Core user journey](product.md#8-core-user-journey) |
| BR-05 | Maintain one summary per pull request. Only verified Critical and High defects qualify for inline comments. | FR-REPORT-001, FR-REPORT-002 |
| BR-06 | A rating does not dismiss a finding. A dismissal applies only to the same unchanged behavior in the same pull request. | FR-FEEDBACK-001, FR-FEEDBACK-002 |
| BR-07 | Preserve valid partial findings and disclose missing coverage. Count a partial result separately even after successful recovery. | NFR-REL-001 through NFR-REL-003, NFR-REL-005 |
| BR-08 | Disconnecting a repository immediately blocks access to its retained data. Only an authorized reconnection of the same repository before expiry can restore access. | FR-REPO-003, FR-REPO-004, NFR-OBS-005 |
| BR-09 | Slopslap never uses user data for training. With OpenRouter, apply the same zero-retention routing and no-training restrictions across public and private repositories, including fallback routes. With an installed AI tool, tell the operator that the terms of their own account apply. | [Model training data policy](#model-training-data-policy), NFR-SEC-006, NFR-SEC-009 |
| BR-10 | Evaluate detection quality against independent labels. User ratings cannot establish recall, and operational savings cannot offset a failed quality safeguard. | FR-EVAL-002 through FR-EVAL-004, NFR-AI-002, NFR-AI-003 |

## 6. External Integrations

**Section status** — Approved

### 6.1 GitHub

Use one GitHub App for user sign-in and repository installation. [ADR 0003](adr/0003-use-a-github-app.md) records the decision. A self-hosted installation will have its own GitHub App ([ADR 0022](adr/0022-ask-github-for-changes.md)).

| Interaction | Required behavior | References |
| --- | --- | --- |
| Sign-in and user actions | Establish identity through the app's user authorization flow. Use user access tokens for GitHub actions performed on a user's behalf. Check current repository permissions separately. | FR-AUTH-001, FR-AUTH-002 |
| Installation | Limit review access to connected repositories covered by an active installation. Signing in does not connect a repository. | FR-REPO-001, FR-REPO-003 |
| Automated reviews | Validate webhook deliveries. Use installation access tokens for background work, including reading authorized changes and publishing review comments. | NFR-SEC-005, FR-PR-001, FR-REPORT-001, FR-REPORT-002 |
| Access changes | If an installation is suspended, removed, or loses repository access, stop affected processing and withhold protected data. Recheck access before resuming. | FR-AUTH-002, FR-PR-003 |

Verify that signing out ends the user's session without disconnecting an authorized installation. Removing a user's access must block their dashboard requests even if the installation still processes reviews for other authorized users.

### 6.2 OpenRouter

Route code review and finding verification through OpenRouter under [ADR 0002](adr/0002-use-openrouter-for-mvp-inference.md). Apply NFR-SEC-006 to every inference attempt and NFR-REL-006 to retries. Record the actual provider, model, and usage when available under NFR-OBS-002. An unavailable compliant route must result in an explicit coverage gap.

### 6.3 Installed AI tools

Start Claude Code or Codex on the machine as [ADR 0021](adr/0021-use-installed-ai-tools.md) describes. Apply NFR-SEC-009 to every request and NFR-REL-006 to retries. Record the tool, its version, the model, and the usage when available.

## 7. Constraints

**Section status** — Approved

| Constraint | Implication for the MVP | Source |
| --- | --- | --- |
| Solo development | Keep the release independent of model training and a separate experiment management interface. | [MVP scope](product.md#9-mvp-scope), FR-EVAL-003 |
| GitHub authorization | Access depends on the current permissions of both the user and the installation. Treat unavailable authorization evidence as insufficient. | FR-AUTH-002, [ADR 0003](adr/0003-use-a-github-app.md) |
| External inference | Model availability is limited to routes that satisfy the privacy policy, including during recovery. | NFR-SEC-006, NFR-REL-002 |
| Evidence available to the reviewer | Code and available project context limit which claims can be verified. Disclose uncertainty and missing coverage. | FR-REVIEW-001, FR-VERIFY-002 |
| Evaluation data | Use independently labeled cases for defect detection metrics. Exclude user data from training. | FR-EVAL-003, [Model training data policy](#model-training-data-policy) |
| One Linux machine | The dashboard, API, worker, and database run together. The worker needs the AI tools of the user. | FR-SETUP-001, FR-SETUP-003 |
| Early beta workload | Evaluate performance at the approved workload. Capacity targets do not define customer quotas or demonstrated capacity. | NFR-SCALE-001 |

## 8. Out of Scope

**Section status** — Approved

The [product MVP exclusions](product.md#out-of-scope) apply to these requirements. Browser-based verification, automated test data preparation, agent-generated fixes, additional Git platforms, billing, and enterprise administration remain outside this release.

The following boundaries clarify how the approved decisions apply to the MVP.

- Code evidence and reproduction guidance do not imply that Slopslap executed the application or verified an entire user journey. A [recording](#fr-verify-003--show-confirmed-defects-in-a-recording) runs only the code around one defect, with replacements for the rest.
- A manual re-review requests analysis. It grants no authority to modify code or merge a pull request.
- The CLI covers offline evaluation. Experiment management and internal operational dashboards are outside the product UI.
- Running a model on the machine is outside this release. An installed AI tool still sends code to its provider. Independently sourced research experiments may continue separately.
- Slopslap does not combine several AI tools or switch between them during a review.

## 9. Open Questions

**Status** — Open. The following items require evidence or a future decision. They do not change the approved MVP scope.

| ID | Question | Where to resolve | Related requirements |
| --- | --- | --- | --- |
| OQ-01 | Which GitHub App permissions and event subscriptions support all required operations, including distinguishing explicit team access from default organization access? | Architecture and integration tests | FR-AUTH-002, NFR-SEC-005 |
| OQ-02 | How should installation removal or loss of access affect the recovery window when no administrator explicitly disconnects the repository in Slopslap? | Resolved by [ADR 0009](adr/0009-repository-removal-recovery.md). Confirmed removal starts the same 720-hour window as a disconnect. Temporary suspension alone blocks access without starting the clock. | FR-REPO-004 |
| OQ-03 | Which models and compliant endpoints meet the quality, latency, and cost goals? What inference budget should apply per review? | Research and experiments | FR-VERIFY-002, NFR-SEC-006 |
| OQ-04 | Which datasets, matching rules, sample sizes, and quality thresholds support the final evaluation? | Dataset and experiments | NFR-AI-001, NFR-AI-002 |
| OQ-05 | Which benchmark conditions and latency targets apply beyond the 1,000-line case? | Performance testing | NFR-PERF-001, NFR-SCALE-001 |
| OQ-06 | How will observed review sessions measure human verification time against a comparable baseline? | Evaluation protocol | NFR-AI-004 |
| OQ-07 | What evidence would justify revisiting explicit training consent after adoption? | Future product review | [Model training data policy](#model-training-data-policy) |
| OQ-08 | Do the terms of Anthropic and OpenAI allow automatic reviews with the subscription of the user? | Before a public release. See [ADR 0021](adr/0021-use-installed-ai-tools.md). | FR-SETUP-003 |
| OQ-09 | Can Claude Code and Codex be limited so that code under review has no effect on the machine? | Resolved on 2026-12-28 for the [checked versions](setup.md#check-the-installed-ai-tools). Repeat for new versions. | NFR-SEC-009 |
| OQ-10 | Does GitHub accept a GitHub App whose addresses are on the user's own machine, without a webhook? | First installation with the real GitHub. See [ADR 0022](adr/0022-ask-github-for-changes.md). | FR-SETUP-002 |
| OQ-11 | Under which license may others install Slopslap? | Resolved on 2026-12-29: the [Apache License 2.0](../LICENSE). | FR-SETUP-001 |
