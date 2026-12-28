# Slopslap Dataset Design

**Document status** — Approved

## 1. Dataset Overview

**Strategy** — Approved on 2026-12-20. The [pilot scope](#24-pilot-scope-and-admission-checks) is approved. Source eligibility, coverage, and label quality remain pending validation.

Start by measuring which defects the full review pipeline finds and misses. Then evaluate whether verification removes unsupported findings without hiding real defects. Once that baseline exists, test whether risk classification can reduce review cost while preserving detection quality.

### 1.1 Dataset groups and build order

The three groups serve different research questions. Each group can draw on the same eligible revisions, subject to a shared repository split.

| Order | Dataset | Unit of analysis | Question |
| --- | --- | --- | --- |
| 1 · P0 | C — End-to-end evaluation | A pull request at a specific revision, with independently identified defects and supporting evidence | Which defects did the full pipeline report, miss, or incorrectly claim? |
| 2 · P0 | B — Finding verification | A candidate claim about a revision, paired with the exact context shown to the verifier | Does the evidence support publishing the claim, refute it, or leave it uncertain? |
| 3 · P1 | A — Risk classification | A code change with context available before review | Can review effort be allocated more efficiently without sacrificing defect detection? |

**Why evaluation comes first.** Suppose a revision contains two independently confirmed defects. The generator proposes only one, and the verifier correctly accepts it. Group B records a correct verification decision. Group C records one detected defect and one miss. Without the independent reference set, the missed defect would be invisible.

Group A is a later research task. Risk labels and thresholds remain open. A file path or change category alone cannot establish the impact of a change.

### 1.2 Evidence and labels

Start with [TypeScript and Python](research.md#112-language-scope-and-transfer). Assess coverage and feasibility separately for each language. Follow the [human annotation protocol](research.md#113-ground-truth-and-annotation-strategy) for Gold reference labels. The [Silver workflow](#6-annotation-guidelines) applies only to training.

1. Record what a reviewer can conclude from the exact evidence available to the verifier. Preserve the context and the reason for the judgment.
2. Examine admissible evidence about the reviewed revision, including relevant tests or later fixes. Record whether the underlying defect is supported, refuted, or unresolved. A human adjudicator assigns the final labels.

A defect can be real while the supplied context is insufficient to confirm it. Keep these judgments separate. Preserve **Valid**, **Invalid**, and **Uncertain** as verification outcomes. Exclude later fixes, post-review test results, annotation notes, and reference labels from verifier inputs.

### 1.3 Shared safeguards

- Document permission for each intended use before admitting a source. Follow the [training data policy](requirements.md#model-training-data-policy). Exclude customer code and feedback from training.
- Apply the [repository grouping rules](research.md#114-data-splitting-and-validation-strategy) across all three groups. Keep forks, related repositories, pull request revisions, and context variants together across both languages.
- Build the benchmark first, then use development partitions for iteration. Reserve the final test set for evaluation after model selection, calibration, and threshold decisions are complete.
- Compare quality, token usage, and cost under the same [evaluation controls](research.md#83-comparison-controls). Report measured results only after validation.

## 2. Data Sources

**Source strategy** — Approved on 2026-12-20. Combine published datasets, real GitHub pull requests, and synthetic cases. The survey below identifies candidates. No individual source has been admitted for training, redistribution, or final evaluation.

The source categories describe where evidence comes from. The [dataset groups](#11-dataset-groups-and-build-order) describe what Slopslap measures. A published benchmark and a directly collected pull request may describe the same change. Count it once and keep all derivatives together.

### 2.1 Published datasets

The figures below come from publisher documentation reviewed on 2026-12-20. They describe different units and releases. Slopslap has not reproduced the counts or audited the complete datasets.

| Candidate | Published evidence | Recommended use and limitation |
| --- | --- | --- |
| [ReviewBench](https://github.com/review-bench/ReviewBench) | 219 PRs from 187 repositories, including 68 TypeScript and 41 Python PRs. The repository lists MIT and supplies human-reviewed reference findings. | **First pilot for end-to-end evaluation.** Start with the five TypeScript and four Python PRs in the public 25-task subset. Separate defects from style, documentation, and other advice. Check original repository terms. |
| [Martian Code Review Bench](https://huggingface.co/datasets/code-review-bench/code-review-bench) | The CC BY 4.0 dataset card describes 136 offline issues across 50 PRs and 150 human assessments of comment quality in online Task 2. | Inspect Task 2 for verifier examples. A developer acting on a suggestion and a reviewer assessing comment quality are different signals. Neither settles defect validity. Check language coverage and pin the release before use. |
| [SWE-CARE](https://huggingface.co/datasets/inclusionAI/SWE-CARE) | The Apache 2.0 card reports 7,086 development and 671 test instances. Its overview mentions Python and Java while its language field lists Python. | Reserve for additional Python coverage. Inspect the language field and changed files before sampling. Preserve the publisher's test boundary. |
| [CRJudgeBenchmark](https://huggingface.co/datasets/dcloud347/CRJudgeBenchmark) | 1,199 examples from 124 PRs in nine repositories. The card assigns a binary trustworthiness label and specifies no dataset-wide license. | **Hold.** Verify permissions and language coverage first. Binary labels cannot distinguish a refuted claim from one with insufficient evidence. |

The [Martian repository](https://github.com/withmartian/code-review-benchmark) reports 173 offline golden comments, while the dataset card reports 136 offline issues. Record the release, counting unit, and filtering rules before comparing totals. The offline material also derives from the Greptile benchmark. Treat those sources as related during duplicate checks.

The [SWE-PRBench study](https://arxiv.org/abs/2603.26130) provides a useful comparison for evaluating review output against human feedback. Treat it as a methodological reference until the underlying artifacts and reuse terms have been checked.

### 2.2 Real GitHub pull requests

Inspect fixes that include regression tests. Use the fix to investigate the earlier behavior. For an end-to-end review case, identify the change that introduced the defect and reconstruct the evidence available at review time. If that change cannot be established, retain the example only as a candidate for a narrower verification exercise.

| Candidate | Evidence inspected | Remaining check |
| --- | --- | --- |
| TypeScript · [Zod #6789](https://github.com/colinhacks/zod/pull/6789) · [MIT](https://github.com/colinhacks/zod/blob/main/LICENSE) | The patch changes JSON Schema conversion and adds tests for composed schemas, including rejection by an individual member. | Check the relevant rejection case before and after the fix. Separate it from unrelated assertions in the patch. |
| Python · [HTTPX #3116](https://github.com/encode/httpx/pull/3116) · [BSD 3-Clause](https://github.com/encode/httpx/blob/master/LICENSE.md) | The patch changes client timeout handling and adds an asynchronous test for sending a newly constructed request. | Reproduce the async case. Establish separate evidence before making a claim about synchronous clients. |

Both examples are merged fixes. The survey inspected their diffs and did not run their tests. Verify licenses at the selected revisions and check discussion content separately. A merge, a later edit, or an unanswered comment cannot establish a label on its own.

### 2.3 Synthetic cases

Start with small, original paired cases for behavior that public review threads rarely explain. Hold the claim and UI code constant where possible and change one piece of evidence.

| Claim about a disabled Submit button | Evidence visible to the verifier | Expected assessment for the fixture |
| --- | --- | --- |
| The form incorrectly blocks submission. | Confirmation is required and the user has not confirmed. | Invalid |
| The form incorrectly blocks submission. | The applicable confirmation rule is missing. | Uncertain |
| The form incorrectly blocks submission. | The user has confirmed, all other conditions pass, and the guard still blocks submission. | Valid |

These are proposed test expectations. A human must check the fixtures against their specifications. Keep variants in the same partition and report synthetic results separately from real PRs.

The [synthetic code review comments dataset](https://huggingface.co/datasets/SalutefaceAAC/synthetic-code-review-comments) lists Apache 2.0 and 920 training rows. Its preview includes TypeScript and Python examples with repeated patterns. Use it as a source of ideas for fixture design. Repeated templates and suggested fixes make it a poor choice for independent end-to-end evaluation.

### 2.4 Pilot scope and admission checks

**Scope** — Approved on 2026-12-20. The pilot covers 11 candidate pull requests and three synthetic scenarios. These are collection targets. Record the number of usable cases after screening.

| Source | Target | Purpose |
| --- | --- | --- |
| ReviewBench public subset | Five TypeScript PRs and four Python PRs | Establish an end-to-end evaluation baseline. |
| Zod #6789 and HTTPX #3116 | One fix per language | Test whether a historical defect can be reconstructed and verified. |
| Slopslap fixtures | Three variants of the Submit example | Check whether a verifier distinguishes intended behavior, missing evidence, and a defect. |

Use Martian and SWE-CARE as supplementary references. Keep CRJudgeBenchmark on hold pending a permissions review. Report synthetic results separately from results on real changes.

1. **Inventory the nine ReviewBench candidates.** Record repository, base and head revisions, changed-file languages, reference categories, source version, and permitted uses. Treat the public subset as development material. Exclude its repository groups from the final test set if used for iteration.
2. **Reconstruct the two fix examples.** Check whether each regression test fails before the fix and passes afterward under equivalent conditions. Keep the later test, patch, and discussion out of historical verifier inputs.
3. **Build a controlled intent case.** Review all three Submit variants together for consistency, then assess them independently with only the designated context. Keep the reference answer hidden during assessment.
4. **Decide eligibility per use.** Record provenance, attribution, privacy screening, duplication, evidence sufficiency, and separate permissions for evaluation, training, and redistribution. Quarantine unclear cases. Do not infer downstream permissions from a benchmark repository's license.

For each language, report how many revisions can be reconstructed, which defects have independent support, and which claims are refuted or unresolved. Record exclusions and reasons. Track human annotation time, collection costs, and whether another run reproduces the same inputs. Defer dataset size targets, class proportions, and risk thresholds until those checks are complete.

## 3. Data Collection

**Strategy** — Approved on 2026-12-20. Use the GitHub API for pull request discovery and metadata. Use full Git clones to reconstruct historical repository context for research and offline evaluation. [ADR 0011](adr/0011-full-clones-for-offline-review.md) records the decision. Production checkout strategy remains open.

### 3.1 Select the review event

Choose the point at which the reviewer would have received the change. A pull request number alone is ambiguous because later pushes can change the diff.

| Source | Collection procedure |
| --- | --- |
| ReviewBench | Pin the benchmark release and task ID. Resolve the specified repository and revisions. Keep reference findings with the evaluator. |
| GitHub fixes | Use the fix and its regression tests to investigate the earlier defect. Identify the introducing change before using it for end-to-end evaluation. If only the faulty behavior can be reconstructed, consider the case for verification alone. |
| Synthetic scenarios | Pin the fixture version, scenario ID, claim, and visible context. Store the expected outcome separately. Keep all variants in one split. |

For a historical review, record the repository identity, pull request number, review cutoff, base SHA, head SHA, and merge-base SHA. Preserve the source of each value. Include descriptions, requirements, and discussion only when their content at the cutoff can be established. Omit unverifiable optional context and record the gap.

### 3.2 Reconstruct the repository

1. **Screen the source.** Check the [admission criteria](#24-pilot-scope-and-admission-checks) before collecting repository content. Record the permitted use and any restrictions.
2. **Reuse one full clone per repository.** Keep the cache in the collection environment. Fetch missing pull request or fork revisions from authorized sources and verify their exact identities. If a required revision cannot be recovered, flag the case as incomplete. Never substitute the current branch tip.
3. **Rebuild the change.** Compare the recorded merge base with the reviewed head. Check the changed paths and patch against the source task or historical diff where available. Investigate discrepancies before admitting the case.
4. **Export a clean workspace.** Make the historical head tree and review diff available to the retrieval process. Expose base files or earlier history only when the experiment calls for them. Apply the same repository scope and context budget to comparable runs.
5. **Record the reconstruction.** Save a manifest with source identifiers, revision IDs, collection and export versions, context policy, input checksums, and any exclusions. On rerun, compare the exported inputs with the manifest. A changed input requires investigation before reuse.

### 3.3 Separate review inputs from reference evidence

The collector can inspect the full history. The reviewer can search the exported files within the assigned [context condition](research.md#92-evidence-available-to-the-verifier). Only selected evidence enters the model input.

| Reviewer may receive | Reserved for the evaluator |
| --- | --- |
| Reviewed diff, revision-scoped files, and verified contemporaneous requirements | Later fixes, tests added after review, subsequent discussion, and test outcomes obtained during adjudication |
| The candidate claim and evidence allowed by the experiment | Human labels, annotation rationale, expected fixture results, and benchmark answers |

Keep the clone, Git object store, other workspaces, and evaluator records outside the reviewer's accessible paths. Prevent retrieval through remotes or live repository lookups. A checkout at an earlier commit is insufficient if the reviewer can still read later objects. Check exported links and metadata for paths or identifiers that expose answers.

### 3.4 Pilot acceptance checks

- **Reproducibility.** Rebuild a case after the upstream branch advances. The pinned tree, diff, and permitted context must retain their checksums.
- **Isolation.** Put a unique marker in a later fix and another in an annotation. Verify that neither appears in reviewer-accessible files, history, retrieval results, or model inputs. Confirm that a marker in an allowed file remains discoverable.
- **Missing evidence.** Simulate an unavailable head revision. Record the exclusion and preserve the other cases for reuse.
- **Defect evidence.** For each fix example, record the test environment and before-and-after results. A human must confirm that the observed difference addresses the claim under the [annotation protocol](research.md#113-ground-truth-and-annotation-strategy).

**Validation status** — The first three checks passed on 2026-12-28. The [results](#35-pilot-collection-results) are below. Defect evidence awaits the confirmation of a person.

### 3.5 Pilot collection results

**Status** — Collected on 2026-12-28. The labels are suggestions of a model until a person has checked them with [`evaluate label`](setup.md#evaluate-real-pull-requests). None of them is Gold yet. Until then, development runs may use them as provisional labels, which cannot support a quality decision.

| Language | Candidates | Rebuilt | Excluded | Suggested defects |
| --- | --- | --- | --- | --- |
| TypeScript | 6 | 5 | 1 | 22 |
| Python | 5 | 4 | 1 | 20 |

[`sources.jsonl`](../apps/worker/evaluation/pilot/sources.jsonl) has the commits, the license, the permitted uses, and the reason for each decision. ReviewBench is pinned at commit `64281f31df08`.

- **Excluded.** `simnaut/emdash#2` changes 408 files, more than GitHub lists in a comparison. `gagneurlab/PROTRIDER#10` has no license at the reviewed commit, so it is quarantined.
- **Permissions.** The other nine repositories have an MIT or BSD license at the reviewed commit. It covers evaluation, also with a hosted model. Training was not checked. The code stays out of this repository, although the licenses permit copies with their notice.
- **Use.** All nine are development material. Their repositories must not appear in the final test.
- **Privacy.** The review hides credentials before a model sees them, and found values that look like some in four cases. Names and addresses of authors inside the files were not removed.
- **Discrepancies.** For `TechDebtMCP#135` and `statswales-frontend#626`, ReviewBench lists fewer or more changed lines than its own commits contain. The commits are used. All confirmed findings are in files that they change.
- **Cost.** Full history of the nine repositories takes 70 MB. A first run took 10 seconds and a repeated one 2 seconds. Selective retrieval would save little here.
- **Reproducibility.** Two runs with new clones gave the same checksums.

Of the 104 confirmed ReviewBench findings in the seven rebuilt cases, 46 became 35 suggested defects. The other 58 were left out: most are advice about tests, documentation, or structure, and the rest are wrong, intended, or cannot happen at the reviewed commit. [`drafts.jsonl`](../apps/worker/evaluation/pilot/drafts.jsonl) names the reason for each. No suggestion is critical, because ReviewBench does not use that level.

A model checked the first 41 suggestions a second time, without the first severities and reasons, and only by reading. It rejected four, which were left out, and gave another severity to 15. The new severity is used for 13 of them. The two historical fixes stay high, because one lets forbidden data pass and the other also affects redirects. Each of these suggestions names the result of this check. Version `pilot-2` adds five defects that the [first pilot run](experiments.md#63-first-pilot-runs) reported and the benchmark did not list. They favor the model that found them, so results also have to be read without them. Both checks come from models, so they can share mistakes and do not replace the check of a person.

Both fixes could be reconstructed as end-to-end cases, because the pull request that introduced the defect was found. The case reviews that earlier pull request, and the fix stays with the evaluator.

| Fix | Introduced by | Behavior | Before the introduction | After it | After the fix | Regression test of the fix |
| --- | --- | --- | --- | --- | --- | --- |
| Zod #6789 | #5587, `bf96635d` | `fromJSONSchema` with `allOf` and one closed member, given a forbidden key | Rejected | Accepted | Rejected | Fails before the fix, passes after |
| HTTPX #3116 | #1840, `ff9813e8` | `send` with a new `httpx.Request` to a silent server, client timeout of 0.3 s | Timeout | No answer after 2.5 s | Timeout | Fails before the fix, passes after |

The HTTPX result is the same for `Client` and `AsyncClient`. Environment: Linux, Node.js 26 with Vitest 4, and Python 3.11 with httpcore 0.13.7 for the introduction and 1.0.4 for the fix.

The suggestions for `Codebase-Conversion` come from reading only. Its code was not run.

## 4. Data Schema

**Design** — Approved on 2026-12-20. The schema separates the change under review, the claims a reviewer makes, and the evidence used to score those claims. The [evaluation CLI](setup.md#evaluate-the-reviews) implements cases, provenance, and reference defects, and checks them before each run. Context variants, assessments, and pilot validation are pending.

### 4.1 Record groups

| Group | Record identity | Contents |
| --- | --- | --- |
| Repository | `repository_id` | Stable source identity, related repository group, languages, and license evidence at the selected revision. |
| Review case | `case_id` | For a PR, record the repository, PR number, review cutoff, base, head, merge base, and diff reference. For a synthetic case, record the fixture version and scenario ID. |
| Candidate finding | `candidate_id` | Case, claim, file, affected location, trigger, supporting evidence, and severity when applicable. Keep the originating run identifiable. |
| Ground truth | `reference_defect_id`, `candidate_id`, or `assessment_id`, depending on the record | Independently identified defects, human judgments of candidate validity, and assessments of the evidence available under each context condition. |
| Provenance | `case_id` within a dataset version | Source identifiers, collection time, dataset and schema versions, checksums, attribution, permitted uses, and reconstruction notes. |

```mermaid
erDiagram
    REPOSITORY o|--o{ REVIEW_CASE : supplies
    REVIEW_CASE ||--|| PROVENANCE : records
    REVIEW_CASE ||--o{ REFERENCE_DEFECT : contains
    REVIEW_CASE ||--o{ CANDIDATE_FINDING : receives
    REVIEW_CASE ||--o{ CONTEXT_VARIANT : provides
    CANDIDATE_FINDING ||--o{ ASSESSMENT : receives
    CONTEXT_VARIANT ||--o{ ASSESSMENT : scopes
```

Keep reference defects independent of generated candidates. A case with two reference defects and no candidates must still contribute two missed defects to end-to-end recall. A synthetic fixture can have provenance without a GitHub repository.

### 4.2 What the reviewer saw

Each context variant identifies the case, context condition, and exact evidence supplied at a review stage. Preserve the input checksum and the references needed to reconstruct that input. When a second assessment receives more evidence, retain the first input and record the expanded input separately.

Each assessment links one candidate to one context variant from the same case. For Gold records, record the human judgment of **defect validity** once for the claim at the reviewed revision. Record **evidence sufficiency** and **expected verdict** for each context variant. Store model votes, provisional Silver targets, and confidence separately from human judgments.

For example, consider a claim that a caller can pass a null value to a function that dereferences it. The following illustrative evaluator record combines the claim judgment with two assessments.

```json
{
  "case_id": "example-01",
  "candidate_id": "claim-01",
  "defect_validity": "confirmed",
  "assessments": [
    {
      "assessment_id": "assessment-01",
      "context_id": "diff-only",
      "evidence_sufficiency": "insufficient",
      "expected_verdict": "uncertain"
    },
    {
      "assessment_id": "assessment-02",
      "context_id": "diff-and-caller",
      "evidence_sufficiency": "sufficient",
      "expected_verdict": "valid"
    }
  ]
}
```

The diff shows the dereference. The second input also shows a reachable caller passing null. The defect is the same in both assessments. Only the evidence available to the verifier changes. Keep the judgments, reference defects, and annotation rationale outside the reviewer workspace.

### 4.3 Storage and validation

| Tool or format | Responsibility |
| --- | --- |
| JSONL | Preserve raw records and human annotations in separate files. Keep stable IDs across exports. |
| Pydantic | Validate individual records against the declared schema version before conversion. |
| Parquet | Store derived training and analysis tables. Include only fields allowed for the intended use. |
| YAML | Describe collection settings, context conditions, and export configuration. |
| Git | Pin repository revisions and version configuration. Rebuild workspaces under the [collection procedure](#32-reconstruct-the-repository). |

Before export, check references across files. Reject a candidate paired with another case's context, a duplicate assessment ID, or a case without provenance. Check that related examples stay in the same split and that reviewer inputs contain no answer fields. Compare IDs, record counts, and judgments before and after conversion. Preserve missing values so an unassessed claim cannot silently become an Invalid or Uncertain example.

[ADR 0012](adr/0012-offline-dataset-formats.md) records the storage decision. The [annotation protocol](research.md#113-ground-truth-and-annotation-strategy) governs human judgments.

## 5. Label Definitions

**Status** — Approved on 2026-12-20. These definitions apply to the [pilot](#24-pilot-scope-and-admission-checks). Label quality and class distributions remain unmeasured.

### 5.1 Defect validity

Record `defect_validity` once per claim at the reviewed revision. The human adjudicator considers all admissible evidence, including later tests that establish what happened at that revision.

| Value | Decision rule |
| --- | --- |
| `confirmed` | The claimed failure occurs under the stated conditions and violates the applicable behavior. |
| `refuted` | Evidence rules out the claimed failure or establishes that the behavior is intentional under those conditions. |
| `unresolved` | After investigation, the adjudicator cannot establish whether the claim is true. Flag the claim for further review. |

Leave an unassessed claim unlabeled. An `unresolved` judgment records an investigation that has already taken place.

### 5.2 Evidence sufficiency

Record `evidence_sufficiency` separately for each input shown to the verifier. Assess visible evidence before opening the evaluator records.

| Value | Decision rule | Example |
| --- | --- | --- |
| `sufficient` | The visible evidence establishes or refutes the claim. | A reachable caller passes null to an unguarded dereference. |
| `insufficient` | A necessary fact is missing. Record which fact would resolve the question. | The diff omits the caller and the input contract. |
| `conflicting` | Available evidence supports incompatible conclusions and the reviewer cannot resolve the conflict. | Two applicable specifications disagree about whether null is allowed. |

### 5.3 Expected verdict

`expected_verdict` is the human reference answer for one claim and one context variant. Keep model confidence and abstention separate from this answer.

| Defect validity | Visible evidence | Expected verdict |
| --- | --- | --- |
| `confirmed` | Sufficient to establish the claim | `valid` |
| `refuted` | Sufficient to rule out the claim | `invalid` |
| `confirmed` or `refuted` | Insufficient or conflicting | `uncertain` |
| `unresolved` | Any | Hold for adjudication. Do not infer a training label from unresolved validity. |

If a reviewer considers the visible evidence sufficient but reaches the opposite conclusion from the adjudicator, pause scoring. Recheck the revision, claim, and supplied context under the [annotation protocol](research.md#113-ground-truth-and-annotation-strategy). A disagreement alone cannot establish an `uncertain` verdict.

For example, a requirement may explicitly disable Submit until the user confirms an address. If the user has yet to confirm, the defect claim is refuted. A verifier that sees the rule and the user state should return `invalid`. A verifier that sees only the disabled button should return `uncertain`.

### 5.4 Finding category

Use `category` to group findings for error analysis. The category describes the claim and stays independent of its verification outcome.

| Value | Scope | Example |
| --- | --- | --- |
| `logic_error` | Incorrect calculation or decision | A discount applies twice. |
| `runtime_error` | Unexpected failure during execution | A reachable null dereference stops processing. |
| `security` | A protection fails | A protected operation lacks an authorization check. |
| `data_integrity` | Stored records violate an invariant | A failed update leaves inconsistent balances. |
| `concurrency` | Behavior depends on overlapping operations | Two workers claim the same review. |
| `performance` | A change adds avoidable work with measurable impact | A list view issues a separate query for every row. |
| `resource_management` | Resources remain allocated after use | An error path leaves a connection open. |
| `error_handling` | A failure is mishandled or hidden | The API reports success after a failed write. |
| `edge_case` | A boundary or uncommon input is mishandled | An empty list produces an invalid page count. |
| `requirement_mismatch` | Implementation conflicts with a cited requirement | Checkout remains blocked after all required confirmations. |
| `code_slop` | Optional maintainability advisory | An unnecessary abstraction obscures a simple decision. |

Apply the [reporting requirements](requirements.md#fr-report-001--maintain-a-single-pull-request-summary) when assigning defect severity. A confirmed reference defect may have a known impact even when a particular input warrants an uncertain verdict. Keep that impact in the evaluator records. Unresolved reports and Code Slop advisories carry no defect severity.

Evaluate [Code Slop advisories](requirements.md#fr-review-002--report-code-quality-concerns-as-advisories) separately from defect verification. Exclude them from defect precision and recall. Risk classification labels remain open until the pilot provides evidence for defining them.

## 6. Annotation Guidelines

**Policy** — Approved on 2026-12-20. Human adjudication establishes reference answers. Unanimous model votes can supply additional training examples after a batch passes a human audit. This workflow applies to offline defect annotation. It leaves the live review pipeline unchanged.

### 6.1 Assign the partition first

Apply the [repository grouping rules](research.md#114-data-splitting-and-validation-strategy) before routing cases. Keep the assigned partition when an annotator changes a label. A human audit of a training example cannot move it into the final test set.

| Status | How an example qualifies | Allowed use |
| --- | --- | --- |
| Gold | A human completes the evidence and validity checks and assigns a reference verdict. | Training, validation, calibration, or final testing within the assigned partition. |
| Silver | Three models independently return the same decisive verdict and the batch passes its audit. | Training only. |
| Pending | A panel is incomplete, a vote is uncertain, votes differ, an audit is outstanding, or adjudication remains open. | Exclude from training and scoring until resolved. |

Gold and Silver describe the source of a label. Valid, Invalid, and Uncertain describe the assessment of a claim. A human can assign a Gold Uncertain verdict when the visible evidence is insufficient or conflicting.

### 6.2 Collect independent votes for training

Give three distinct models the same claim, reviewed revision, context variant, and [label definitions](#5-label-definitions). Each model records its verdict and supporting evidence without seeing other votes, later fixes, or human answers. Never combine votes from different context variants.

| Panel result | Action |
| --- | --- |
| Three Valid or three Invalid | Save the provisional target for Silver screening. Include the case in the random audit population. |
| Two votes agree and one differs | Send the case to a human. Preserve the disagreement. |
| Any Uncertain vote, including three Uncertain votes | Ask a human to identify missing or conflicting evidence. |
| Missing, malformed, or mismatched vote | Hold the case for human review. Two usable votes cannot qualify it for Silver. |

Record the case, candidate, context and input checksum, model identifiers, prompt version, individual votes, rationales, and audit batch. Keep these records outside verifier inputs. A unanimous verdict never fills the human `defect_validity` or `evidence_sufficiency` fields.

### 6.3 Adjudicate a Gold example

1. Read only the claim and the evidence shown to the verifier. Save the visible-evidence judgment and rationale before opening later evidence.
2. Check the historical code, applicable requirement, and relevant tests or fixes. Record the underlying defect judgment and cite the supporting evidence.
3. Apply the [verdict rules](#53-expected-verdict). If the judgments conflict, recheck the revision and context. Keep unresolved cases pending and record what would resolve them.
4. For final test examples, save the complete human assessment before revealing any model suggestion or prediction. Keep audit votes hidden until the human judgment is recorded so the comparison remains independent.

For example, all three models may claim that a disabled button blocks checkout incorrectly. If a human finds an applicable requirement in the supplied context that explicitly requires the button to stay disabled, record the Gold Invalid verdict and count the original consensus as an audit error. Preserve the votes for analysis.

### 6.4 Audit and release Silver batches

Randomly sample from all unanimous candidates, including both proposed verdicts. Record the population, sample IDs, selection procedure, and random seed. Human review of disputed cases alone cannot estimate the error rate among unanimous cases.

Report the number sampled, completed human judgments, disagreements with consensus, and unresolved cases. Break down results by language and proposed verdict where coverage permits. Retain each completed human assessment as Gold and count the example once in a mixed export. Keep unresolved examples pending.

**Pending pilot evidence.** Select the panel models, audit rate, minimum evidence for release, and acceptable error limits before admitting Silver data. Keep a batch on hold if the criteria are undefined, unmet, or cannot be assessed. After acceptance, only the remaining eligible unanimous examples enter the Silver training pool.

Compare Gold-only, Silver-only, and mixed training runs under the [research experiment plan](research.md#131-experiment-groups). All three use the same held-out Gold evaluation cases. No panel has been run and no batch has been accepted.

## 7. Data Cleaning

**Policy** — Approved on 2026-12-20. Screen each record for its intended use before export. Record quality, annotation status, and permission to use the source are separate checks. For example, a clean Silver example remains ineligible for validation.

### 7.1 Decide what can proceed

| Status | Meaning | Next action |
| --- | --- | --- |
| Accepted | The record passes the cleaning rules for the requested use. | Check [annotation eligibility](#61-assign-the-partition-first) and partition membership before export. |
| Quarantined | Evidence, permissions, or conflicting records need investigation. | Block export. Record the reason and what would resolve it. |
| Rejected | The record is ineligible for this use or duplicates a retained example. | Exclude it from the export. Preserve a permitted reason and canonical reference where applicable. |

### 7.2 Apply the cleaning rules

| Condition | Action | Release check |
| --- | --- | --- |
| Missing or invalid fields | Quarantine records that fail the [schema checks](#43-storage-and-validation). | Restore required fields from the source and verify all links. |
| Corrupt diff or missing revision | Retry reconstruction using the pinned revisions. | Verify the base, head, merge base, and diff before reuse. Exclude unrecoverable cases. |
| Sensitive information | Block exposure. Remove or mask restricted values where permitted. | Recheck the sanitized input. If the change affects the claim, reassess the new context before use. |
| Unclear or prohibited use | Quarantine unclear permissions and reject prohibited uses. | Verify permissions for the selected revision and purpose. Retain only metadata permitted by the source terms. |
| Evidence from after the cutoff | Isolate later fixes, comments, and test results in the evaluator records. | Rebuild the review input and repeat the [isolation check](#34-pilot-acceptance-checks). |
| Generated files | Apply the declared scope and record omitted paths and reasons. | If an omitted file could change a verdict, flag the evidence gap for review. |
| Conflicting labels | Check whether both judgments concern the same revision, claim, and visible evidence. | Send genuine conflicts for [human adjudication](#63-adjudicate-a-gold-example). Preserve the disagreement. |

### 7.3 Distinguish duplicates from useful variants

Compare records at the unit being exported. For a verifier example, check the revision, claim, affected location, and visible input. Collapse exact repeats into one example and retain permitted source references. Preserve distinct model votes, repeated-run measurements, and duplicate reports needed for evaluation.

Flag similar patches across forks, cherry-picks, and benchmark releases for review. Record why a pair was merged, grouped, or retained. Keep related cases together under the [repository split rules](research.md#114-data-splitting-and-validation-strategy). Repeat the overlap check after partition assignment.

For example, the same null-dereference claim can be Uncertain with only the diff and Valid with the caller included. Preserve both context variants in one partition. A repeated import of the diff-only example should contribute one training row.

### 7.4 Record each decision

For every disposition, record the permitted record ID, dataset version, intended use, rule, reason, decision time, and any replacement ID. Keep sensitive values out of the decision log. Recheck affected records after a correction. Report input and output counts by source and language so exclusions can be examined for bias.

## 8. Data Preprocessing

**Procedure** — Approved on 2026-12-20. Build reproducible model inputs and separate scoring records from the accepted data. Implementation and validation remain pending.

### 8.1 Build the input for each task

| Task | Visible input | Held separately |
| --- | --- | --- |
| End-to-end review | The historical diff and the workspace permitted by the experiment. | Reference defects, later fixes, test outcomes, and scoring notes. |
| Finding verification | The claim, language, affected location, diff, and evidence allowed for this context variant. | Human judgments, panel votes, audit results, and training targets. |
| Risk classification | Change information available before review. | Later findings and outcomes. Defer labeled exports until the risk criteria are defined. |

1. **Resolve the case.** Load the pinned manifest and verify the input checksums. Check the permitted use, cleaning status, and repository group. Preserve the assigned partition across every derived artifact.
2. **Prepare the evidence.** Use a stable file order and preserve paths, diff markers, line references, indentation, and code literals. Keep any normalized representation used for duplicate detection separate from the code shown to the reviewer.
3. **Render the input.** Select only the fields allowed for the task. Record the template version, evidence references, and rendered input checksum. Inspect the rendered input for evaluator-only data, including answer-bearing filenames and metadata.
4. **Attach targets by ID.** For supervised training, associate the input with its eligible Gold or Silver target. For evaluation, keep Gold answers in the scoring records until predictions are saved. Preserve cases with zero generated candidates when computing recall.

### 8.2 Match evidence across models

Measure the rendered input with each model's pinned tokenizer, including template overhead. For a direct comparison, choose evidence that fits every participating model and verify that each receives the same claim and evidence. Token counts may differ. Record the tokenizer revision, token count, budget, and any omitted material per model.

If one model cannot fit the caller that establishes a defect, silently cutting that caller would change the question. Either prepare a shared shorter variant and reassess its expected verdict, or exclude the case from the matched comparison and report the coverage gap. Evaluate longer contexts separately under [EXP-008](research.md#131-experiment-groups).

### 8.3 Verify the export

Derive Parquet tables from validated JSONL records using the versioned YAML configuration. Record the source manifest, preprocessing revision, partition assignments, and output checksums. Fit any data-dependent transformation on the training partition alone.

| Check | Expected result |
| --- | --- |
| Repeat the export with identical inputs | Stable example IDs, evidence order, rendered input checksums, and targets. |
| Compare source and output records | Every exported row resolves to its source. Every omission or expansion has a recorded reason. |
| Inspect held-out partitions | Only Gold examples appear in validation, calibration, and final scoring. No training repository group overlaps a held-out group. |
| Insert a marker into a reference answer | The marker remains absent from the rendered input and reviewer-accessible metadata. |
| Shorten a context until decisive evidence disappears | The shorter variant receives its own assessment or is excluded with a recorded reason. |

## 9. Exploratory Data Analysis

**Analysis plan** — Approved on 2026-12-20. **Results** — Pending Validation.

Use the [pilot](#24-pilot-scope-and-admission-checks) to find gaps in coverage and test the collection and annotation process. Run exploratory analyses on development data. Keep final test examples and answers out of decisions about sampling, prompts, context limits, and model selection.

### 9.1 Measurements

| Question | Measurement | Decision it informs |
| --- | --- | --- |
| What did we collect? | Count distinct repository groups, repositories, PRs, revisions, claims, and assessments by source and language. List synthetic scenarios separately. | Identify missing coverage and reliance on a single repository. |
| How large are the changes? | For each reviewed revision, count changed files, additions, deletions, and total changed lines. Report generated-file exclusions separately. | Select representative workloads and identify unusually large cases. |
| How much evidence fits? | Measure rendered tokens by model, language, and context variant. Report the fraction of inputs exceeding each budget and inspect the evidence lost. | Decide which contexts support a matched comparison. |
| Which labels occur? | Use the [class distribution rules](#10-class-distribution) to count verdicts and evidence judgments. | Establish which binary and three-class comparisons have usable examples. |
| Which defects are represented? | Count independent reference defects by category and severity, including defects missed by the generator. | Identify gaps for additional collection or controlled fixtures. |
| How often do models agree? | Count unanimous Valid, unanimous Invalid, and other complete panels. Report panels containing Uncertain and incomplete panels separately. | Estimate the workload routed to human review. |
| How reliable is consensus? | Compare original unanimous votes with completed independent human audits. Report errors by proposed verdict and language where counts permit. | Inform Silver release criteria and audit sampling. |
| What did cleaning remove? | Reconcile collected records with Accepted, Quarantined, and Rejected counts by source, reason, and language. | Detect systematic exclusions and prioritize collection fixes. |

### 9.2 Interpret the pilot

**Context limits.** For [CodeBERT and the other candidates](research.md#102-model-candidates), include template overhead in each token count. Inspect whether the 512-token CodeBERT input retains the decisive evidence. A missing guard or caller can change the correct verdict. Report both overflow frequency and the number of affected judgments under the [matched evidence rules](#82-match-evidence-across-models).

**Panel quality and effort.** Calculate unanimity over complete three-vote panels. A panel with any Uncertain vote requires human review, even if all three agree on Uncertain. Calculate the audit error rate over sampled unanimous cases with completed Gold judgments. Count unresolved audits separately and retain the original votes after correction. Never pool disputed referrals with the random audit sample.

Measure active human minutes for preparation, referrals, audits, and corrections per completed annotation. Compare with a human-only workflow on comparable claims and contexts. Record model usage separately. Without a comparable baseline, report observed effort and leave time savings unknown. This measure concerns dataset preparation. [RQ5](research.md#124-human-verification-effort) measures developers' effort during PR review.

**Reporting.** Save the dataset version, input manifest, analysis revision, filters, group assignments, and denominators. For small samples, show individual observations and counts alongside rates. Include medians and ranges for change sizes and token lengths. Report unavailable measurements explicitly. Describe language differences alongside source and repository coverage before attributing them to language.

## 10. Class Distribution

**Analysis plan** — Approved on 2026-12-20. **Results** — Pending Validation.

Count each label at the level where it was assigned. One claim can have several context variants and a different expected verdict for each. Counting every variant as a new defect would inflate the apparent defect count.

### 10.1 Counting rules

| Distribution | Count once per | Report |
| --- | --- | --- |
| Defect validity | Adjudicated claim at a specific revision | Confirmed, Refuted, and Unresolved. List unassessed claims separately. |
| Evidence sufficiency | Human-assessed claim and context pair | Sufficient, Insufficient, and Conflicting. |
| Gold expected verdict | Finalized Gold assessment for a claim and context pair | Valid, Invalid, and Uncertain. Exclude pending adjudications from the denominator. |
| Silver training target | Eligible Silver example after batch approval | Valid and Invalid. Uncertain is ineligible under the [panel rules](#62-collect-independent-votes-for-training). |
| Reference defect category and impact | Distinct independently established defect at the reviewed revision | Category and Critical, High, Medium, or Low severity. Include missed defects. |
| Annotation status | Candidate and context pair at the reporting cutoff | Gold, Silver, and Pending. Count an audited example under its current status once. |

Report Code Slop advisories separately. Preserve the distinction between a human Uncertain verdict, a model abstention, and an unresolved underlying claim. Keep cases with zero candidates in the end-to-end inventory.

### 10.2 Check coverage before training

1. **Describe the observed mix.** Show counts, denominators, and proportions by source, language, and development partition. Separate real and synthetic examples, Gold and Silver targets, and distinct repository groups. Mark an empty denominator as unavailable.
2. **Check concentration.** For each class, report how many repository groups contribute examples and the largest group's share. Compare the mix before and after cleaning. Investigate whether a repeated fixture or one repository accounts for most examples.
3. **Check selection effects.** Compare unanimous cases, human referrals, and random audits. Report the number of eligible Uncertain targets in Gold. Adding Silver can reduce the share of Uncertain examples in a mixed pool because only decisive votes qualify.
4. **Document unsupported comparisons.** If independent examples are too sparse for a class or severity, identify the affected metric and mark the comparison inconclusive. Keep the three-class experiment pending if there are too few defensible Uncertain labels.

### 10.3 Respond to gaps

If a class appears rarely, first check the source mix, excluded records, and annotation rules. Prefer additional independent cases for real-world coverage. Use controlled synthetic variants to investigate a specific behavior and report their results separately.

Any experiment with class weights or resampling must use training data alone. Record the original and effective training counts so the intervention can be reproduced. Preserve the observed validation, calibration, and final test distributions. No balancing method, target class ratio, or minimum sample size has been selected.

## 11. Dataset Splitting

**Strategy** — Approved on 2026-12-20. The [research split plan](research.md#114-data-splitting-and-validation-strategy) sets provisional targets for the share of examples in each partition. Keep related examples together even when the resulting proportions differ from the targets. Actual counts and feasibility remain pending validation.

| Partition | Target | Eligible labels | Purpose |
| --- | ---: | --- | --- |
| Training | 70% | Gold, eligible Silver, or both | Fit model parameters for the selected experiment. |
| Validation | 10% | Gold | Compare configurations and select checkpoints. |
| Calibration | 10% | Gold | Calibrate confidence and choose abstention and escalation thresholds. |
| Final test | 10% | Gold | Evaluate frozen configurations against human answers recorded before exposure to model predictions. |

### 11.1 Assign groups before annotation

1. **Link related cases.** Group repositories with their forks and related repositories across sources and languages. Include every revision of a pull request, every claim about those revisions, and every context variant. Group synthetic cases by source template. A fixture derived from a real change inherits the source group.
2. **Reserve the final test groups.** Exclude groups already used for development, including [pilot examples](#24-pilot-scope-and-admission-checks) used to adjust the workflow. Keep final test inputs and answers outside model selection and exploratory analysis.
3. **Assign the remaining groups.** Allocate whole groups to training, validation, and calibration. Apply the [annotation rules](#61-assign-the-partition-first) within each partition. A change in label quality leaves the assignment intact.
4. **Verify the split.** Run the [leakage checks](#12-data-leakage-prevention) before training. Save the dataset version, grouping rationale, assignments, split procedure, and any random seed. Record exclusions and their reasons.

Report the unit counted for each task, the actual example counts and proportions, and the number of independent groups per partition. Break down coverage by language, class, and defect severity. Ten context variants of one claim provide one underlying claim for analysis of independent coverage.

### 11.2 Preserve language boundaries

For [transfer experiments](research.md#112-language-scope-and-transfer), use only the source language for training, validation, and calibration. Keep target-language test cases identical across comparable runs. Report each language separately in mixed-language experiments.

For example, if a multilingual repository contributes Python cases to the final test set, its TypeScript changes and forks stay out of development. Filtering by file extension alone would miss that relationship.

### 11.3 Handle limited data

If independent validation and calibration sets are too sparse, reserve the final test groups and use grouped cross-validation on the remaining development groups. For each fold, exclude all records from the held-out groups, including Silver variants, from fitting and model selection. Score only held-out Gold examples. Use their out-of-fold predictions to calibrate confidence and choose thresholds.

Record the fold assignments and freeze the model, prompts, thresholds, and scoring rules before final evaluation. If the final test lacks independent examples for a required metric such as critical defect recall, report that comparison as inconclusive. Preserve the original assignments.

## 12. Data Leakage Prevention

**Policy** — Approved on 2026-12-20. Run the following checks when building a split and after changes to source records, grouping, or preprocessing. The checks are planned. No dataset release has passed them yet.

### 12.1 Check the release

| Risk | Check | Response |
| --- | --- | --- |
| Related examples cross partitions | Compare repository groups, PR identities, claim variants, and synthetic template IDs across partitions and folds. | Resolve conflicting assignments before fitting. Keep related records together. |
| The same change appears under different IDs | Compare exact content and inspect similar patches across forks, cherry-picks, and published datasets using the [duplicate rules](#73-distinguish-duplicates-from-useful-variants). | Review suspected matches, record the decision, and regroup or exclude confirmed overlaps. |
| Future evidence reaches the reviewer | Rebuild the [historical workspace](#33-separate-review-inputs-from-reference-evidence) and check files, accessible history, retrieval results, and rendered inputs against the review cutoff. | Quarantine the case until its permitted context can be reproduced. |
| An answer appears in model input | Inspect rendered prompts, paths, metadata, and retrieved text for reference labels, expected outputs, panel votes, and annotation notes. | Remove the disclosure and regenerate the affected inputs. Reassess any changed evidence. |
| Held-out data influences fitting | Check the IDs used to fit preprocessing, resample classes, train models, select checkpoints, and calibrate thresholds against each stage's permitted partition. | Rebuild affected artifacts from eligible records and repeat dependent runs. |
| Final results influence model selection | Compare the frozen run manifest with the configuration actually evaluated. Record when the test set was accessed. | Disclose any tuning based on test outcomes. Treat the affected comparison as exploratory and require independent cases for a new final evaluation. |

### 12.2 Exercise the checks

Use controlled fixtures to verify that the checks catch known violations before relying on them.

- Place two variants of one claim in different partitions. The split check must identify both IDs and the shared group.
- Put a copy of a training patch under another repository name. The duplicate check must flag it even when the PR numbers differ.
- Insert distinct markers into a later fix, an annotation, and an allowed historical file. Only the historical marker should be retrievable. This also verifies that retrieval was active during the test.
- Include a Silver example from a held-out group in a fold's training export. The eligibility check must reject it.

### 12.3 Record the outcome

Save the dataset and split versions, checks performed, affected IDs, decisions, and rerun results. Keep unresolved cases out of the affected export. Repeat the checks after corrections and identify any earlier experiments that used contaminated inputs.

These checks cover the data Slopslap controls. A model may have encountered public repositories or benchmark answers during pretraining. Document known exposure and uncertainty alongside results, particularly for [cross-language comparisons](research.md#112-language-scope-and-transfer).

## 13. Data Quality Validation

**Release criteria** — Approved on 2026-12-20. **Validation results** — Pending Validation.

### 13.1 Evaluate each export

Run the checks against the exact files proposed for a specific use. Record the dataset version, intended use, check results, evidence, and unresolved issues. A training export and a final evaluation export have different label requirements.

| Gate | Passing condition | Evidence to retain |
| --- | --- | --- |
| Schema | 100% of exported records pass the declared schema. | Schema version, record counts, and validation report. |
| Required fields | 100% of records contain all required fields for their case type and resolve their references. | Missing-field and broken-reference counts. |
| Leakage | Zero unresolved cross-partition overlaps or disclosures of evaluator-only information. | [Leakage check results](#121-check-the-release) and reviewed matches. |
| Sensitive data | Zero detected restricted values remain in the export, including metadata. | Scan scope, redacted findings, and remediation results. |
| Permissions | Every source is cleared for each intended use and destination. | [Source permissions](#15-licensing-and-privacy), restrictions, and required notices. |
| Revision identity | Every real case resolves to its pinned revisions. Every synthetic case resolves to its versioned fixture and scenario. | Reconstruction results and input checksums. |
| Gold labels | Every Gold assessment has a completed human decision and supporting rationale. | Assessment IDs and adjudication records. |
| Silver labels | Every Silver target belongs to a batch that passed the [human audit](#64-audit-and-release-silver-batches) and appears only in training. | Batch IDs, audit criteria, sample, and decision. |
| Reproducibility | A clean rebuild reproduces the expected record identities, inputs, targets, and partition membership. | [Rebuild report](#17-reproducibility) and manifest comparison. |

### 13.2 Record the release decision

Hold an export when an applicable check fails or lacks evidence. Record why a check does not apply, such as the Silver audit for a Gold-only release. Correct the source or quarantine the affected records, regenerate the export, and repeat the checks. Preserve the exclusion counts so that removing failed cases cannot conceal a coverage gap.

For example, while the Silver audit threshold is undefined, a mixed training export stays on hold. A separately rebuilt Gold-only export can proceed if it passes its own checks. Report the mixed experiment as pending.

Use pilot evidence to set the Silver audit rate and error limit, assess class imbalance, and define minimum sample sizes for the planned comparisons. A release can pass the integrity checks and still lack enough independent critical defects to support a recall estimate.

## 14. Dataset Versioning

**Decision** — Approved on 2026-12-20. Keep all Slopslap dataset repositories on Hugging Face Hub private during the initial phase. This includes synthetic examples and all training, validation, calibration, and final test artifacts. [ADR 0013](adr/0013-hugging-face-dataset-hub.md) records the storage and visibility decisions. No repository has been created and no data has been uploaded.

### 14.1 Prepare a release

1. Build a clean export from the [validated source records](#43-storage-and-validation). Include only files cleared for the intended use and external hosting. Keep full Git clones, local workspaces, credentials, and quarantined material outside the upload directory.
2. Record the schema version, source revisions, preprocessing configuration, split assignments, and file checksums in a release manifest. Use a dataset card to explain the release scope, permitted uses, limitations, and changes since the previous version.
3. Before each transfer, confirm the destination owner, private visibility, authorized readers, and upload permissions. Keep evaluator-only evidence outside any repository accessible to the reviewer. After release approval, upload the approved files using the [Hub upload workflow](https://huggingface.co/docs/datasets/en/upload_dataset).
4. Record the Hub repository ID and full commit hash in the experiment record alongside the code revision. A readable tag can help people find a release. Use the commit hash to reproduce it.

### 14.2 Reproduce an experiment

Pass the recorded commit hash as [`revision`](https://huggingface.co/docs/datasets/en/loading) when loading the dataset. For an exact file-level copy, download the [snapshot at that revision](https://huggingface.co/docs/huggingface_hub/en/guides/download) into an isolated workspace with appropriate access. Verify the manifest, file checksums, and split membership before running the experiment. If the revision is unavailable or verification fails, stop and record the mismatch. Never silently substitute the latest release.

When a label changes, correct the source annotation, regenerate the affected exports, and record a new revision. Identify experiments that used the earlier revision. Recheck the approved uses before transferring changed files.

**Pending validation** — After an authorized pilot upload, retrieve the pinned version in a clean environment and compare it with the local export. Repeat after a later release to verify that the original experiment still resolves to the same inputs.

## 15. Licensing and Privacy

### 15.1 Check permissions by artifact and use

For each source, record its origin, exact revision or release, applicable terms, attribution requirements, review date, and the evidence supporting each permitted use. Check code, review discussions, annotations, and derived artifacts separately. A benchmark may contain contributions from many repositories.

| Intended action | Evidence required before proceeding |
| --- | --- |
| Collect and retain a case | Document permission to obtain and retain the selected material. Identify any handling or deletion restrictions. |
| Evaluate or train a model | Record evaluation and training permissions separately. Include the permitted processing environment and any restrictions on derived data. |
| Send evidence to a hosted model | Check the source restrictions and the approved inference route before transmission. Include annotation panels in this check. |
| Upload to the private Hub | Confirm external hosting rights, authorized readers, and destination visibility under [ADR 0013](adr/0013-hugging-face-dataset-hub.md). |
| Redistribute an artifact | Verify redistribution rights and required notices for the exact files. Public release requires a separate decision. |

Keep an unclear use on hold. If a source permits local evaluation only, exclude it from training and hosted exports. Retain only the records allowed under the source terms.

### 15.2 Keep product data separate

Apply the [model training data policy](requirements.md#model-training-data-policy) to every training export. Use independently sourced material. Exclude code, diffs, prompts, findings, reports, and feedback collected through Slopslap, including material from public repositories. Connecting a repository or submitting a rating grants no training permission.

Collect only the evidence needed for the task. Remove credentials, personal identifiers, and unrelated private content before model calls or export. If removal changes what a reviewer can conclude, reassess the sanitized context. Use the [approved inference policy](requirements.md#nfr-sec-006--protect-repository-content-during-external-inference) for repository content, including retries and fallbacks. Stop the affected call if no compliant route is available.

Trace a synthetic product review and its feedback through the workflow. Verify that neither reaches training files, annotation prompts, or the private dataset repository. Record the result without copying sensitive values into logs.

## 16. Bias and Limitations

The pilot tests whether the workflow is feasible. Its selected examples cannot establish how often defects occur in customer pull requests.

| Source of bias | How it can distort results | What to report or compare |
| --- | --- | --- |
| Selection of merged fixes | Known, reproducible bugs may be easier to identify than defects that nobody reported. | Report fix-derived examples separately and retain cases with zero generated findings. |
| Incomplete reference findings | An unmatched claim may be a genuine defect missing from the reference set. | Investigate disputed matches under the annotation protocol and disclose unresolved cases. |
| Repository and language concentration | A few projects can dominate the apparent difference between TypeScript and Python. | Report independent group counts and each language's source mix. |
| Model consensus | The panel may share a blind spot. Unanimous cases may also be easier than human referrals. | Report random audit errors separately from disagreement outcomes and compare against the Gold-only run. |
| Synthetic templates | Repeated structures can reward pattern recognition. | Group variants by template and report synthetic results separately. |
| Context loss | Truncation or redaction may remove the one guard that refutes a claim. | Record the lost evidence and compare models on matched inputs. |
| Prior model exposure | Public benchmarks may have appeared in pretraining. | Disclose known exposure and remaining uncertainty even after local duplicate checks pass. |

Report how filtering, source permissions, and failed reconstructions changed the retained population. Where evidence is sparse, identify the claim the data cannot support. For example, a test set containing no critical defects leaves critical recall unavailable.

## 17. Reproducibility

**Status** — Planned. Reconstruction, export, and retrieval results remain pending validation.

### 17.1 Capture a release manifest

Record the dataset and schema versions, source revisions or fixture IDs, preprocessing code revision, configuration, grouping and split assignments, random seeds, annotation revisions, and input checksums. Include the tokenizer and template revisions when they affect the exported inputs. Link the applicable audit, exclusion, and release reports through access-controlled references.

Store the final Hub repository ID and full commit hash in the experiment record after upload. Keep the source Git revision, processing code revision, and Hub revision distinct. Each identifies a different part of the rebuild.

### 17.2 Rebuild and compare

1. Start in a clean environment using the recorded tool versions and configuration. Resolve the pinned sources and confirm access for the intended use.
2. Reconstruct the historical workspaces and synthetic fixtures. Compare the diff, permitted context, and rendered input checksums with the manifest.
3. Restore the recorded annotations, votes, and audit decisions. Reusing those decisions allows a rebuild to reproduce the original targets. A fresh annotation run creates a new version.
4. Reapply the recorded cleaning decisions, group assignments, and transformations. Compare stable IDs, split membership, target values, and row counts. Investigate any mismatch before using the rebuilt export.
5. Repeat the [quality gates](#13-data-quality-validation). After an authorized transfer, retrieve the pinned Hub revision and verify the downloaded files against the release checksums.

Record which checks passed, failed, or could not run. If a source revision is unavailable, identify the affected cases and stop the affected comparison. An accessible copy of an earlier export may support replaying that experiment even when rebuilding it from source is no longer possible. Report those outcomes separately.

### Documentation progress

- [x] Section 1 — Dataset purposes, build order, and safeguards approved.
- [x] Section 2 — Source survey, pilot scope, and admission checks approved. Individual sources still require verification.
- [x] Section 3 — Full clones and isolated historical review workspaces approved for offline collection. The pilot is collected, and its labels await a person.
- [x] Section 4 — Record groups, assessment dimensions, and storage formats approved.
- [x] Section 5 — Validity, evidence sufficiency, expected verdicts, and finding categories approved.
- [x] Section 6 — Gold adjudication, Silver screening, and random human audits approved. Audit parameters await pilot evidence.
- [x] Section 7 — Cleaning rules and record dispositions approved. Pilot counts remain pending.
- [x] Section 8 — Preprocessing and export checks approved. Execution remains pending.
- [x] Section 9 — Exploratory analysis plan approved. Results pending validation.
- [x] Section 10 — Class distribution analysis plan approved. Results pending validation.
- [x] Section 11 — Grouped splitting and the limited-data fallback approved. Actual proportions remain pending validation.
- [x] Section 12 — Leakage checks and corrective actions approved. Execution remains pending.
- [x] Section 13 — Release criteria approved. Pilot results and statistical thresholds remain pending.
- [x] Section 14 — Private Hugging Face Hub repositories approved for the initial phase. Transfer and recovery checks remain pending.
- [x] Sections 15–17 — Documented source permissions, privacy, limitations, and reproducibility.
- [x] All 17 sections approved on 2026-12-20. Pilot execution, source admission, and empirical validation remain pending.
