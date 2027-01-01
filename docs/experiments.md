# Slopslap Evaluation Protocol and Experiment Registry

**Document status** — Approved

## 1. Evaluation Protocol

**Decision** — Hybrid matching approved on 2026-12-20. The judge configuration, audit parameters, acceptance thresholds, and experimental results remain pending validation.

The evaluation asks two separate questions. Did the verifier make a defensible decision from the evidence it received? Did the full pipeline detect the defects in the reviewed change? A correct decision to abstain can still leave a real defect undetected.

### 1.1 Prepare a comparison

1. Pin the dataset revision, [partition](dataset.md#11-dataset-splitting), case IDs, and scoring rules. Verify that the required Gold labels and input checksums are available before inference. Exclude evaluator-only evidence from the reviewer's inputs.
2. For the MVP, compare unfiltered review (B1) with LLM verification (B2). Use B2 as the primary reference for later verification methods. Apply the [comparison controls](research.md#83-comparison-controls) to keep candidates and starting evidence fixed unless the experiment explicitly varies them.
3. Use development data to validate matching and set quality criteria. Freeze the model and judge configurations, prompts, matching rules, audit procedure, and thresholds before final testing. Create a new evaluation record when the criteria change.

### 1.2 Match reported defects to reference defects

Match confirmed defect reports within the same case and reviewed revision. Preserve the original report ID and all candidate reference IDs. Score advisories and unresolved findings separately.

| Stage | Procedure | Output |
| --- | --- | --- |
| Rule-based search | Use file paths, changed regions, symbols, and caller relationships to find plausible references. A different line number alone cannot rule out a match. | Candidate pairs and the reasons for selecting them. |
| Semantic judgment | Give the judge the claim, candidate reference, and relevant evidence. Compare the four dimensions below. Require a decision and a rationale tied to the evidence. | Match, distinct defects, or undecided. |
| Human adjudication | Inspect ambiguous or competing matches, conflicting evidence, and reports with no plausible reference. Record the final decision and rationale. | A resolved mapping, a refuted claim, or a documented reference gap. |

| Dimension | Question for the evaluator |
| --- | --- |
| Location | Do both descriptions identify the affected code or a demonstrably related point in the same execution path? |
| Root cause | Does the same underlying mistake explain both reports? |
| Trigger condition | Can the reported failure occur under the conditions described by the reference? |
| Impact | Do both descriptions establish the same observable failure or consequence? |

For example, a reference says that a user can delete another user's order. A report points to a missing ownership check in `deleteOrder`. Match them when the evidence connects that missing check to the same unauthorized deletion. A report that the handler returns the wrong status for a missing order describes a separate defect, even if it points to the same line.

An unmatched report may expose an omission in the reference set. Send it for review before counting it as a false positive. If the omission affects scoring, flag the comparison as incomplete. Preserve the frozen reference version and record corrections in a new version for all affected configurations.

### 1.3 Validate the judge

On development cases, randomly sample automatic matches and automatic non-matches. Have a human record an independent decision before seeing the judge's verdict. Compare both decisions on the same pairs. Track false matches, missed matches, unresolved cases, and sample sizes separately. Keep deliberately selected ambiguous cases out of the random audit estimate.

Also inspect reports with no candidate pair. A correct judge cannot recover a reference that the search stage discarded. Record search omissions separately from judge errors.

Before automatic scoring is accepted, document the judge model and version, prompt, routing criteria, audit sampling procedure, and acceptable error limits. Until those criteria are satisfied, require human confirmation of mappings used for final scores. Keep judge decisions separate from [Gold and Silver annotation](dataset.md#6-annotation-guidelines).

**Implementation.** The [evaluation CLI](setup.md#evaluate-the-reviews) has a rule-based search (`search-1`), a judge (`judge-1`), and a check of the judge. Until the judge is accepted, a person decides about every report, so the check covers all of them and needs no sample. The CLI hides the judge's answers while a person decides. A judge matches a pair only if it answers "yes" for all four dimensions. No judge has been validated.

### 1.4 Calculate and interpret scores

Use the [research metric definitions](research.md#121-candidate-classification-and-defect-detection). Report raw counts and denominators for each configuration and language.

| Measure | Counting rule |
| --- | --- |
| Candidate classification | Compare the verifier's decisions with the Gold verdict for the exact context variant. Report the confusion matrix and per-class precision, recall, F1, and macro-F1 where defined. |
| End-to-end precision | Divide valid confirmed defect reports by all confirmed defect reports. |
| End-to-end recall | Divide distinct reference defects detected by all reference defects, including those missed during generation. An uncertain report alone earns no detection credit. |
| Critical recall | Apply the recall calculation to reference defects labeled Critical, regardless of the severity assigned by the reviewer. |
| End-to-end F1 | Use the harmonic mean of end-to-end precision and recall. Report an unavailable result when the calculation is undefined. |
| Duplicate rate | Divide repeated confirmed reports of an already reported defect by all confirmed defect reports. Each reference defect earns recall credit at most once. |
| Unresolved rate | Divide candidates awaiting human verification by all candidates entering the pipeline. Report failed assessments separately. |
| Report quality | Score supporting evidence, location accuracy, and severity agreement separately on findings with the relevant independent labels. Disclose missing labels. |
| Cost and latency | Include retrieval, retries, and escalation. Report tokens and cost per PR, cost per confirmed valid finding, and median and P95 latency. Account for evaluation judge costs separately. |

**Scoring fixture.** With three distinct true positives, one false positive, and two missed defects, precision is 75%, recall is 60%, and F1 is approximately 66.7%. This example checks the arithmetic. It is not an experiment result.

### 1.5 Decide whether a comparison passes

Follow the [AI quality requirements](requirements.md#47-ai-quality). Each candidate must meet the absolute minimums and avoid regression against the designated baseline for precision, recall, and critical recall. Lower cost, faster execution, or higher F1 cannot compensate for a failed safeguard.

Report a zero-denominator metric as unavailable. Mark the quality decision inconclusive when criteria are unset, evidence is insufficient, or runs are incomplete or incompatible. Preserve failed cases in the run summary. The [evaluation CLI](requirements.md#39-evaluation-and-metrics) must reject invalid inputs before inference and return a nonzero exit status for invalid inputs or incomplete execution.

## 2. Benchmark Dataset

**Design** — Approved on 2026-12-20. No benchmark release has been admitted or run. Choose the benchmark according to the decision the result will support.

| Benchmark | When to run | Eligible inputs | What the result establishes |
| --- | --- | --- | --- |
| Smoke | On code changes and in CI | Versioned synthetic fixtures, scripted provider responses, and expected outputs | The pipeline handles known inputs, failures, and scoring rules correctly without paid inference. |
| Development | When changing a prompt, model, retrieval policy, or threshold | Eligible ReviewBench and independently reconstructed PRs from development groups. Score against Gold labels. | Which configurations merit further study and where they fail. |
| Final | Once the comparison plan and configurations are frozen | Held-out repository groups with human-verified Gold references assigned before exposure to model answers | Whether the frozen configurations meet the [quality criteria](#15-decide-whether-a-comparison-passes). |

These levels describe how the benchmark is used. The [dataset partitions](dataset.md#11-dataset-splitting) govern which records may enter each stage. Training examples may fit model parameters. Validation selects configurations. Calibration sets thresholds. Keep any group used for development out of final testing.

### 2.1 Build the benchmark

1. **Exercise the scoring path.** Use the [three Submit scenarios](dataset.md#23-synthetic-cases) to test how visible evidence changes the expected verdict. Include a duplicate report, a missed defect, and a failed case. Verify the [scoring fixture](#14-calculate-and-interpret-scores) and confirm that an incomplete run stays visible.
2. **Screen real cases.** Start with the [pilot inventory](dataset.md#24-pilot-scope-and-admission-checks). Nine ReviewBench PRs and two historical fixes are collection targets. A fix can support end-to-end scoring only when the original change and its independent reference defects can be reconstructed. Record narrower uses and exclusions.
3. **Check eligibility.** Require the [release checks](dataset.md#13-data-quality-validation) for the intended use. Retain cases where the generator found nothing. Keep reference defects, panel votes, and later fixes outside the review input. Report synthetic and real cases separately.
4. **Freeze the comparison.** Pin the dataset version, split manifest, group and case IDs, context checksums, reference version, and scoring rules. Use the same eligible cases for paired runs. Disclose missing context and failed cases before interpreting a difference.

### 2.2 Record coverage and reuse

For each benchmark version, report distinct groups, PRs, claims, context variants, and reference defects by language and severity where applicable. Record how many examples were excluded and why. Decide minimum evidence requirements from development data before opening the final test set. A pilot with no critical defects cannot establish critical recall.

Save the full Hub revision for hosted artifacts and the source and processing revisions specified in the [reproduction procedure](dataset.md#17-reproducibility). Rebuild from those identifiers when repeating a run. If final results prompt a design change, return to development and reserve independent cases for the next final evaluation.

## 3. Experiment Registry

**Status** — All ten [research groups](research.md#131-experiment-groups) are planned. Only EXP-001 and EXP-002 have [pilot runs](#63-first-pilot-runs), and those are provisional. The plans below describe the comparisons and the evidence needed to interpret them.

### 3.1 Run record

An experiment ID identifies a question or comparison. Assign a unique run ID to each execution, including repeated trials with identical settings. Link paired runs by ID. Preserve earlier records when a configuration, dataset, or scoring rule changes.

Each group below inherits this record. Resolve the planned fields before execution. Fill the outcome fields from observed evidence and mark unavailable values explicitly.

| Field | What to record |
| --- | --- |
| Experiment ID | Group ID, unique run ID, related run IDs, benchmark level, and execution status. |
| Objective | The decision the comparison informs and its research question. |
| Hypothesis | Approved prediction or exploratory question, including the evidence needed to resolve it. |
| Baseline | Control configuration, matching run ID, and factors held constant. |
| Dataset version | Release revision, partition, case and group IDs, reference version, and checksums. |
| Model configuration | Pipeline and code revisions, requested and actual models and providers, checkpoints, prompts, tokenizers, context policy, and judge configuration. |
| Hyperparameters | Applicable decoding, training, and threshold settings, available seeds, and search budget. Mark irrelevant settings inapplicable. |
| Environment | Hardware, software versions, runtime, and sources of nondeterminism. Record unavailable provider details. |
| Procedure | Ordered steps, controls, scoring version, exclusions, and any deviations from the plan. |
| Results | Per-case predictions and matching decisions, counts, coverage, metrics, and failed or unprocessed case IDs. |
| Error analysis | Representative misses, false positives, disagreements, and evidence that supports each diagnosis. |
| Resource consumption | Tokens, calls, retries, elapsed time, memory, human effort where relevant, and the price basis. Separate training, inference, and judging costs. |
| Discussion | Explain trade-offs, confounders, differences from the baseline, and limits on interpretation. |
| Conclusion | State what the evidence supports, the quality decision when applicable, and what remains inconclusive. |
| Next steps | Identify the follow-up comparison, missing evidence, or reason to stop. |

Under [FR-EVAL-005](requirements.md#fr-eval-005--preserve-reproducible-evaluation-records), an operator must be able to retrieve a run and recompute quality metrics from saved decisions without another model call. Preserve completed case records when an execution fails.

### 3.2 Shared settings for planned runs

- **Data.** Use the [development benchmark](#2-benchmark-dataset) to design comparisons. Run frozen comparisons on the final benchmark. Actual release IDs, sample sizes, and trial counts await the pilot.
- **Compute.** Start offline model trials on the local NVIDIA GeForce RTX 4060 under the [training resource policy](research.md#101-training-resources). Measure peak memory and throughput before committing to a full run. Document any move to cloud hardware. Use approved inference routes for hosted review and verification.
- **Controls.** Apply the [configuration definitions](research.md#81-configurations) and [matched evidence rules](dataset.md#82-match-evidence-across-models). Record exact hyperparameters for each run after feasibility testing. Keep failed trials in the registry.
- **Interpretation.** Use the [approved hypotheses](research.md#7-hypotheses) where specified. Exploratory comparisons have no assumed winner. Results, measured resource use, error analysis, discussion, and conclusions remain pending for every group.

### 3.3 Planned experiments

#### EXP-001 — Unfiltered LLM review

**Objective and baseline.** Establish B1 for RQ1. This control supplies the original candidates for testing H1 in EXP-002.

**Procedure.** Generate candidates once per pinned case using the recorded review model, prompt, decoding settings, and context. Save the pre-verification candidates with stable IDs, including empty results. Score the unfiltered reports against independent reference defects.

**Inspect and follow up.** Separate missed defects during generation from unsupported or duplicate claims. Record generation cost and latency. Pass the exact candidate set to EXP-002.

#### EXP-002 — LLM verification

**Objective and hypothesis.** Test H1 against B1. Does B2 improve precision while preserving recall and critical recall?

**Procedure.** Apply the MVP verification policy to the saved candidates. Permit one additional assessment for uncertainty when new evidence and budget allow. Keep the initial evidence fixed. Record added context, model calls, retries, and verdict changes.

**Inspect and follow up.** Count false reports removed, real defects suppressed, and unresolved claims. Include generation and verification costs in the total. Preserve B2 as the reference for later comparisons.

#### EXP-003 — CodeBERT classification

**Objective and baseline.** Explore the effect of updating the encoder for RQ2. Use a frozen CodeBERT-base encoder with a trained classification head as the supervised control.

**Procedure.** Compare the control with full fine-tuning on matched examples. Record the input limit, learning rate, batch size, epochs, trainable parameters, and seed. Check which evidence survives the 512-token budget.

**Inspect and follow up.** Compare per-class errors, truncation, peak memory, and throughput. Report both supervised runs separately from the zero-shot B3 baseline.

#### EXP-004 — Zero-shot lightweight verification

**Objective and baseline.** Measure how closely each unadapted Qwen model approaches B2 on RQ2. Establish a B3 control for each checkpoint.

**Procedure.** Run Qwen3-0.6B and Qwen2.5-Coder-1.5B-Instruct without labeled prompt examples. Record checkpoint revisions, prompt format, inference precision, input budget, and decoding settings.

**Inspect and follow up.** Track invalid outputs, abstentions, classification errors, latency, and memory. Preserve each checkpoint and input set for its paired EXP-005 run.

#### EXP-005 — Fine-tuned lightweight verification

**Objective and hypothesis.** Test H2. Compare P1 with the corresponding B3 to isolate the effect of training, then with B2 to test whether inference cost and verification latency fall while quality requirements hold.

**Procedure.** Evaluate LoRA for Qwen3-0.6B and QLoRA for Qwen2.5-Coder-1.5B-Instruct. Record adapter rank, scaling, quantization, learning rate, batch size, epochs, and sequence length. For the binary task, compare Gold-only, Silver-only, and mixed training on the same held-out Gold cases. Hold Silver runs until the [audit criteria](dataset.md#64-audit-and-release-silver-batches) are satisfied.

**Inspect and follow up.** Compare class balance, training volume, audit errors, and case difficulty across training pools. Separate adaptation costs from per-review savings. Carry eligible checkpoints into EXP-006 and EXP-007.

#### EXP-006 — Binary abstention versus three-class prediction

**Objective and baseline.** Explore whether a direct Uncertain class improves decisions at comparable coverage for RQ2 and RQ3. Use binary validity prediction with abstention as the control.

**Procedure.** Use the same held-out Gold cases and model family. Calibrate abstention thresholds on the permitted calibration data. Map binary abstentions to Uncertain for the three-way comparison. Leave the study pending if independent Uncertain labels are insufficient.

**Inspect and follow up.** Report the confusion matrix, macro-F1, selective risk, and coverage. Separate model uncertainty from missing evidence. Record the policy carried forward to the cascade.

#### EXP-007 — Cascaded verification

**Objective and hypotheses.** Test H3a against B2 for total inference cost under the quality safeguards. Test H3b against P1 for improved recall while preserving precision. Decide each hypothesis separately.

**Procedure.** Use the exact P1 checkpoint in P2. Escalate only uncertain cases to one further LLM assessment. Freeze the escalation threshold and log the outcome of each stage.

**Inspect and follow up.** Count recovered defects, new errors, escalations, and unresolved cases. Include both stages, retrieval, and retries in cost and latency. Report when one hypothesis passes and the other remains unsupported.

#### EXP-008 — Context ablation

**Objective and hypothesis.** Test H4 against diff-only input. Does relevant context improve accuracy, and do successive additions yield smaller gains per extra token?

**Procedure.** Hold claims and verifier settings fixed. Evaluate the diff, surrounding function, related functions, cross-file dependencies, and available requirements in documented increments. Use the Gold verdict for each exact context variant. Record missing or truncated evidence.

**Inspect and follow up.** Compare each increment on matched claims. Report accuracy change, additional tokens, cost, and latency. If token counts do not increase, leave gain per additional token unavailable. Identify which evidence changed the expected answer.

#### EXP-009 — Cross-language generalization

**Objective and baseline.** Explore transfer for RQ2 and RQ4. Use within-language training as the control for each target language.

**Procedure.** Compare TypeScript-to-Python, Python-to-TypeScript, and mixed-language training on matched target cases. For transfer, restrict fitting, validation, and calibration to the source language. Keep related repositories in one partition across languages.

**Inspect and follow up.** Report per-language errors, context coverage, repository concentration, token use, and training budget. Identify differences that could arise from case mix or prior model exposure before drawing a transfer conclusion.

#### EXP-010 — Human verification effort

**Objective and hypothesis.** Test H5 against developers' existing review workflow. Does Slopslap reduce median active person-minutes per PR while preserving decision accuracy and avoiding additional missed defects?

**Procedure.** Start only after a configuration passes the quality safeguards. Freeze the qualifying configuration and document participant experience, comparable task assignments, workflow order, timing rules, and permitted tools. Count time spent investigating unresolved claims.

**Inspect and follow up.** Compare active review time, correct decisions per adjudicated decision, missed defects, and critical misses. Record interruptions and order effects. Report RQ5 as unanswered if no configuration qualifies. Keep human time separate from automated latency.

### 3.4 Completed runs

[Section 6.3](#63-first-pilot-runs) lists the pilot runs. No final run exists. Add each completed run under its unique ID with the fields in [Section 3.1](#31-run-record). Keep failed or incomplete executions retrievable with their status and partial evidence. Never replace a planned hypothesis with an observed result.

## 4. Model Comparison

**Plan** — Approved on 2026-12-20. Compare configurations on the same eligible cases. Apply the [quality decision](#15-decide-whether-a-comparison-passes) before comparing operational trade-offs. Model selection remains open.

### 4.1 Choose the control

| Question | Candidate and control | What the comparison isolates |
| --- | --- | --- |
| Does verification improve review quality? | B2 versus unfiltered B1 | The effect of verifying the same generated candidates. |
| How close is a lightweight verifier to the MVP? | Each zero-shot B3 and fine-tuned P1 versus B2 | Differences in quality, inference cost, and verification time relative to the verified MVP. |
| Does adaptation help? | Each Qwen P1 versus its own B3 | The effect of task-specific training within a checkpoint family. |
| Does updating the encoder help? | Fully tuned CodeBERT versus a frozen encoder with a trained head | The effect of training the encoder when both runs use labeled data. |
| Does routing uncertain cases help? | P2 versus its matching P1, then P2 versus B2 | The effect of escalation on recall and the total cost relative to LLM verification. |

Follow the [model-specific controls](research.md#102-model-candidates). Match visible evidence across tokenizers and record precision, prompt format, decoding settings, and hardware. If configurations differ in several ways, report the observed trade-off without attributing it to one factor.

### 4.2 Report paired measurements

For each pair, show both run IDs, the number of shared cases, exclusions, each measured value, and the candidate's change from the control. Break down quality by language. Report missing observations and failed cases alongside successful runs.

| Dimension | Measures | Interpretation |
| --- | --- | --- |
| Quality | Precision, recall, F1, critical recall, and underlying counts | Inspect lost critical defects even when aggregate F1 improves. |
| Efficiency | Tokens and inference cost per PR, cost per confirmed valid finding, and total calls | Include retrieval, retries, and escalation. Separate training and judge expenses. |
| Performance | P50 and P95 verification and end-to-end latency, throughput, and peak GPU memory | State units, workload, concurrency, hardware, and measurement scope. |
| Reliability | Calibration error, Brier score, selective risk, coverage, unresolved rate, and failure rate | Use [matched confidence definitions](research.md#122-confidence-and-abstention). Report failed cases over attempted cases and list unprocessed cases separately. |

### 4.3 Select candidates for further evaluation

Record the absolute thresholds, comparison method, minimum evidence, decision objectives, and tie-breaking rules before final testing. An incomplete or incompatible comparison remains inconclusive. A candidate that fails a required safeguard cannot advance on savings alone.

Among passing configurations, retain the [Pareto frontier](research.md#125-model-selection-under-quality-constraints). A configuration leaves the frontier when another eligible configuration is at least as good on every selected objective and strictly better on one. For example, if one verifier costs less and another responds faster at equal quality, both may remain. Report the trade-off and any unmet operational target. If no configuration qualifies, record that outcome. Deployment requires a separate decision.

## 5. Ablation Study

**Plan** — Approved on 2026-12-20. [EXP-008](#exp-008--context-ablation) tests whether additional evidence improves verification accuracy and whether the gain per additional input token diminishes. Keep the claim, reviewed revision, verifier checkpoint, prompt instructions, and decision thresholds fixed.

### 5.1 Add evidence in stages

Begin with the diff and the claim's location. Each subsequent variant retains the previous evidence and adds only the material in its row. Use the same review cutoff throughout.

| Stage | Evidence added | Example question it can resolve |
| --- | --- | --- |
| 0 | Diff and affected location | Which expression can fail? |
| 1 | Surrounding function | Does an earlier guard prevent that failure? |
| 2 | Related functions in the same file | Does a helper normalize the input first? |
| 3 | Relevant cross-file dependencies | Can a caller actually pass the problematic value? |
| 4 | Applicable requirements available at review time | Is the observed behavior intentional? |

Save the exact evidence, checksum, and token count at each stage. If a source is missing or the added evidence forces earlier material out of the input, flag the affected transition. Report the coverage gap and keep it out of the matched increment estimate.

### 5.2 Score each transition

1. Pair adjacent stages by claim and revision. Score each prediction against the Gold verdict for the evidence visible at that stage. A change from Uncertain to Valid can be correct at both stages.
2. For each matched pair of stages, report the number of claims, accuracy at both stages, percentage-point change, and mean additional input tokens per claim. Divide the percentage-point change by the mean token increase. Leave the ratio unavailable when the increase is zero or negative.
3. Report improvements and regressions separately. Inspect cases where the expected verdict changed, the verifier changed its decision, or new evidence had no effect. Include cost, latency, and unresolved counts.
4. To assess diminishing returns, compare increments on the same claims across stages. Report how many claims support the full sequence. If the shared sample is insufficient, leave that part of H4 unresolved.

### 5.3 Relate context effects to other changes

Use the paired controls in [Section 4](#41-choose-the-control) to examine verification, adaptation, and escalation separately. For example, compare P2 with the matching P1 checkpoint to measure the effect of escalation. Comparing a different model with more context changes both factors and cannot establish which one caused the difference.

## 6. Final Findings

**Status** — Pending Experimental Results. The [first pilot runs](#63-first-pilot-runs) are complete, but models prepared their labels and decisions. They provide no evidence yet for a quality improvement, cost reduction, time saving, or production model choice.

### 6.1 Evidence required for each conclusion

| Research question | Evidence to cite | Current status |
| --- | --- | --- |
| RQ1 · Verification effectiveness | EXP-001 and EXP-002 on identical candidates, including valid reports removed and critical defects missed (H1). | Provisional pilot, inconclusive |
| RQ2 · Lightweight verification | EXP-003 through EXP-006 with matched baselines, end-to-end quality, cost, and latency (H2). Include language-specific limits from EXP-009. | Pending |
| RQ3 · Cascaded verification | EXP-006 and EXP-007. Report cost against B2 (H3a) and recall against P1 (H3b) separately. | Pending |
| RQ4 · Context sensitivity | EXP-008 stage-level gains, regressions, token costs, and missing evidence (H4). Use EXP-009 to assess whether the pattern holds across languages. | Pending |
| RQ5 · Human verification effort | EXP-010 matched review sessions, active person-minutes, decision accuracy, and missed defects (H5). Include time spent resolving uncertain findings. | Pending |

### 6.2 Report a finding

For each conclusion, link the completed run IDs, baseline, frozen dataset revision, scoring rules, and evidence requirements. Report the size and direction of the observed change, uncertainty under the predefined comparison method, and limitations. Explain any failed safeguard or missing evidence.

Distinguish a study awaiting execution from a completed comparison with inconclusive evidence. Preserve negative results and failed runs. If no configuration qualifies for the human study, record why EXP-010 could not proceed and leave RQ5 unanswered. Automated latency cannot establish developer time savings.

### 6.3 First pilot runs

**Quality decision** — Inconclusive. No person has checked the labels or the decisions, no label is critical, and no criteria were recorded. The numbers help to find weaknesses. They do not show that Slopslap is good enough.

The first two runs reviewed the [nine pilot cases](dataset.md#35-pilot-collection-results) on 2026-12-28 with `anthropic/claude-haiku-5.5` at revision `1e645efb8141`. All cases finished without a retry. The scores use dataset version `pilot-2` with 42 labels.

| Measure | EXP-001, all candidates | EXP-002, verified |
| --- | --- | --- |
| Run | `2026-12-28T06-22-56-282f37` | `2026-12-28T06-26-48-c76a62` |
| Precision | 61.1% (22 of 36) | 77.3% (17 of 22) |
| Recall | 47.6% (20 of 42) | 38.1% (16 of 42) |
| Recall without the labels that the run itself added | 40.5% (15 of 37) | 35.1% (13 of 37) |
| Recall of high defects | 66.7% (8 of 12) | 58.3% (7 of 12) |
| F1 | 53.5% | 51.0% |
| Unresolved | 0 of 46 | 14 of 46 |
| Correct location | 72.7% (16 of 22) | 64.7% (11 of 17) |
| Expected severity | 50.0% (11 of 22) | 52.9% (9 of 17) |
| Cost of a pull request | $0.012 | $0.043 |
| Median and P95 time of a case | 15.1 s and 68.5 s | 20.7 s and 105.9 s |

The first two runs cost $0.39 together, as OpenRouter's own total confirms.

- **What verification changed.** It held back 14 of 36 reported defects: nine wrong ones and five real ones. It never refuted a claim. All 14 ended as unresolved.
- **Why it held them back.** In several cases, the missing answer was in another file of the repository, such as `electron/main.js` for the claims about `electron/preload.js`, or the tests of the Zod change. Only two of the 14 got a second assessment with more files.
- **What it let through.** Five wrong reports stayed: two are advice about a test and a development container, one is advice about documentation, and two describe failures that other code prevents.
- **What was never found.** Generation missed 22 labels, so verification could not recover them. Four of them are high: `disaster-ninja-1`, `apilix-8`, `codebase-conversion-4`, and `zod-intersection-1`.
- **Missing context.** In four cases, files did not fit into the message (`context-limit`).

A model decided about all 36 reports before it saw the results of the verification. The same model had prepared the labels. Two decisions are debatable: `disaster-ninja/c794f42e/0`, and `zod-intersection/6f5c6986/0`, which names the right line but describes behavior that the change intends. The [records](../apps/worker/evaluation/pilot/runs) name the reason for each decision.

#### More files for uncertain claims

A third run repeated EXP-002 on the same candidates with the prompt `verdict-2`. An uncertain check can now choose from the names of up to 300 code files, instead of only the files that related files import.

| Measure | `verdict-1` | `verdict-2` |
| --- | --- | --- |
| Run | `2026-12-28T06-26-48-c76a62` | `2026-12-28T06-36-00-60c822` |
| Second assessments | 2 of 46 | 15 of 46 |
| Unresolved | 14 of 46 | 10 of 46 |
| Wrong defects refuted | 0 of 14 | 3 of 14 |
| Wrong defects reported | 5 of 14 | 6 of 14 |
| Real defects refuted | 0 of 22 | 1 of 22 |
| Precision | 77.3% (17 of 22) | 73.9% (17 of 23) |
| Recall | 38.1% (16 of 42) | 38.1% (16 of 42) |
| Cost of the verification | $0.28 | $0.45 |
| Median and P95 time of a case | 20.7 s and 105.9 s | 23.5 s and 114.3 s |

- **What worked.** Verification asked for more files far more often. It read `electron/main.js`, found the check that two wrong claims said was missing, and refuted both. It also confirmed one real defect that it had held back.
- **What did not.** Precision and recall did not improve, and verification cost 62% more. It reported one more wrong defect, `apilix/334aad61/4`. It also refuted a real one, `statswales/b07005f2/0`, in the first assessment, so not because of another file. Nine defect claims stayed unresolved, all after a second look.
- **What this cannot show.** Each prompt ran once. Some answers changed without a further file, such as the refuted Zod claim, so part of every difference is chance. The run started from code that was not committed yet, which the record marks. The compiled review code was the same as in the commit.

#### Where defects are lost

Of the 42 labels, generation missed 22 in EXP-001, and verification with `verdict-2` lost another 4. The changed lines of all 42 were in the message, so no label was lost because its own lines were missing.

- **Nine of the 22 need evidence that the message did not contain**, such as a rule in `CLAUDE.md`, the dependencies in `pyproject.toml`, or a file that uses the changed code. Three of them are high.
- **The other 13 were mostly visible**, all in the two largest messages (`apilix` and `codebase-conversion`). One is high.

To see how much of this is chance, generation ran twice more on the same input with the same prompt and model.

| Measure | First run | Second run | Third run | Found in any run |
| --- | --- | --- | --- | --- |
| Run | `2026-12-28T06-22-56-282f37` | `2026-12-28T08-48-28-104224` | `2026-12-28T08-48-29-6abcac` | |
| Labels found | 20 of 42 | 11 of 42 | 12 of 42 | 23 of 42 |
| Without the labels that the first run added | 15 of 37 | 11 of 37 | 11 of 37 | 18 of 37 |
| High labels found | 8 of 12 | 6 of 12 | 7 of 12 | 8 of 12 |

- **Repeating helps a little.** The new runs found three of the 22: `apilix-5`, `codebase-conversion-2`, and `codebase-conversion-8`. All three belong to the 13 visible ones. The other 19 were never found, including all four high ones.
- **The results vary a lot.** Only eight labels were found in every run.
- **An answer can be too long.** In the third run, the largest message of `codebase-conversion` used all 16,000 tokens of the answer, so the review lost the whole group of 15 files. The table uses a separate repetition of that case, `2026-12-28T08-53-06-1bef17`, which finished. The worker now [reviews such a group in halves](architecture.md#answers-that-are-too-long), but no model has been measured with this change.

A model compared the new reports with the labels, and no decisions were recorded, so the precision of the new runs is unknown. Two comparisons are debatable and not counted: `disaster-ninja-2` in both new runs, and `statswales-1` in the second. The split into nine and 13 is also a judgment. The three new runs cost $0.24.

#### More evidence for generation

Generation now also gets the rules and packages of the project, and up to five code files that the model chooses first. It ran three times on the same cases. After the first run, the design changed: the model chooses from the change and the names alone, only for groups that contain code, and a request stays below about 90,000 tokens. The second and third runs measure the current design.

| Measure | Before, three runs | First design | Current design, two runs |
| --- | --- | --- | --- |
| Run | See [above](#where-defects-are-lost) | `2026-12-28T10-54-08-ed2908` | `2026-12-28T11-01-47-022f61`, `2026-12-28T11-01-49-48419f` |
| Labels found, without those that the first pilot run added | 15, 11, and 11 of 37 | 18 of 37 | 12 and 12 of 37 |
| The nine labels that needed more evidence | 0, 0, and 0 of 9 | 6 of 9 | 4 and 1 of 9 |
| The other labels | 15, 11, and 11 of 28 | 12 of 28 | 8 and 11 of 28 |
| High labels found | 8, 6, and 7 of 12 | 7 of 12 | 6 and 4 of 12 |
| Defects claimed | 36, 34, and 37 | 37 | 35 and 35 |
| Cost of a pull request | $0.012 | $0.055 | $0.018 |

- **The evidence works.** Six of the nine labels were found at least once, including the high one `apilix-8`. None of them was found in the three runs before.
- **The total did not improve.** The current design found about as many labels as before, and not more high ones. The number of claims also stayed about the same, so new findings may take the place of others. That is a guess. Two runs cannot separate it from chance.
- **Long requests are expensive.** From 100,000 tokens, the provider charges five times as much for the whole request. In the first design, four such requests cost more than half of the run. In the verification with `verdict-2`, two of 61 requests cost a quarter of the total.
- **What this cannot show.** The same limits apply as above: a model compared the reports with the labels, and the precision is unknown. The comparison was not blind. `disaster-ninja-2`, `gimmes-1`, and `apilix-9` or `apilix-15` were debatable in some runs and not counted there.

The three runs cost $0.82.

#### Smaller groups and a second look

The two largest groups hold most of the labels that were never found. Generation with `candidates-5` therefore [splits large groups and asks twice](architecture.md#groups-and-the-three-looks). The 15 changed files of `codebase-conversion` with 160,000 characters of diff become five groups, and the 14 files of `apilix` become three. An answer may now use 32,000 tokens instead of 16,000. It ran twice with the same model as before.

| Measure | `candidates-4`, two runs | `candidates-5`, two runs |
| --- | --- | --- |
| Run | `2026-12-28T11-01-47-022f61`, `2026-12-28T11-01-49-48419f` | `2026-12-28T13-39-58-1a26b4`, `2026-12-28T13-50-17-3b61ad` |
| Labels found, without those that the first pilot run added | 12 and 12 of 37 | 19 and 22 of 37 |
| High labels found | 6 and 4 of 12 | 8 and 9 of 12 |
| The nine labels that needed more evidence | 4 and 1 of 9 | 3 and 4 of 9 |
| Defects claimed | 35 and 35 | 82 and 92 |
| Cost of the search for a pull request | $0.018 | $0.041 |

- **Both runs found more than any run before.** The best earlier run found 18. Together, the two runs found 25, and 16 of them in both. Four of the 13 labels that no earlier run had found are among them. Most of the gain is in `codebase-conversion`, with nine and eight labels instead of two and five.
- **The claims more than doubled.** Some of the new ones may be real defects without a label, and others wrong. Nobody has checked them, so the precision is unknown. More claims also raise the chance to match a label.
- **The review gets slower and more expensive.** The search took 304 and 237 seconds for `codebase-conversion`, and 135 and 188 seconds for `apilix`. Every claim also needs a check, so verification should cost about twice as much, too.
- **What this cannot show.** Three changes were measured together: the groups, the second look, and the longer answers. The same limits apply as above: a model compared the reports with the labels, and the comparison was not blind. Debatable matches, such as `apilix-7` and `codebase-conversion-9`, are not counted.

The two runs cost $0.75.

#### Verification of the additional claims

`verdict-3` checked all 110 claims of the second run, 92 defects and 18 advisories. In `2026-12-28T14-06-19-b33d38`, OpenRouter rejected every request from the middle of the third case on. The same request worked a few minutes later, and the records do not say why it had failed. `2026-12-28T14-09-53-c350a3` and `2026-12-28T14-12-24-4e412e` checked only the 30 claims that were left. The first of these two was cut off before its last case, so its record still says `running`.

| Measure | Result |
| --- | --- |
| Defects confirmed, unresolved, and refuted | 60, 29, and 3 of 92 |
| Advisories confirmed and unresolved | 16 and 2 of 18 |
| Labels in confirmed claims, without those that the first pilot run added | 18 of 37 |
| High labels in confirmed claims | 8 of 12 |
| Known defects that the check refuted | 0 of 22 |
| Cost of verification for a pull request | $0.087 |

- **The known defects survive.** 18 of the 22 are confirmed. `apilix-11`, `disaster-ninja-3`, `gimmes-1`, and `statswales-1` stay unresolved, so a person would see them as questions.
- **The check removes little.** It refuted three of 92 defects. 40 confirmed defects matched no label at first. The next section decides about them.
- **A large pull request gets a long report.** `codebase-conversion` has 28 confirmed defects, and `apilix` has 22.
- **The whole review is slower and costs more.** Search and verification together cost about $0.13 for a pull request. For `apilix`, they took 270 seconds.

The checks cost $0.78.

#### Decisions about the confirmed defects

A model read the code and decided about all 60 confirmed defects. It is not the model that made the reports. The decisions are drafts in `decisions.jsonl` of `2026-12-28T13-50-17-3b61ad`, and a person has not checked them.

| Decision | Claims |
| --- | --- |
| Matches a label | 21 |
| Real, but no label has it | 12 |
| Wrong, or cannot happen at this commit | 13 |
| Advice, or intended | 8 |
| True, but unlikely to matter | 6 |

- **Provisional precision is 55% (33 of 60).** The two earlier verified runs had 77% and 74%, also from drafts. So the new design finds more, but more of its reports are wrong or not worth reading. With the six unlikely ones as correct, it would be 65%.
- **Twelve real defects were missing from the labels.** One example is a Git push that reports success after an earlier push failed. Another is a change in `httpx` that passes the query in `raw_path`. The labels do not contain them yet, so `evaluate` cannot score this run.
- **Low severity is the weak part.** Only three of the 16 low reports are correct, against 19 of 31 medium and 11 of 13 high ones. Without the low reports, precision would be 68% (30 of 44), and 16 instead of 18 labels would remain. This rule comes from the same run that it is measured on, so it needs a new run.
- **Two of the 40 are repeats.** `d64a685f/3` matches a label that another report also matches, and `eb4b9dab/5` repeats `d64a685f/2`.
- **What this cannot show.** Nine of the decisions are debatable and say so. The 29 unresolved defects and the advisories were not decided.

#### Other models

Three cheaper models with private endpoints ran on the design before this one, with `candidates-4`. Labels in parentheses include debatable matches.

| Model | Run | Labels found | Defects claimed | Cost | Files lost to unusable answers |
| --- | --- | --- | --- | --- | --- |
| `qwen/qwen4-35b-a3b` | `2026-12-28T12-02-07-ec3839` | 3 (5) of 37 | 23 | $0.08 | 7 |
| `z-ai/glm-5.3-flash` | `2026-12-28T12-12-21-0f13b0` | 15 of 37 | 38 | $0.27 | 18 |
| `z-ai/glm-5.3-flash`, longer answers | `2026-12-28T13-00-12-a95703` | 10 (13) of 37 | 54 | $0.25 | 0 |
| `deepseek/deepseek-v4.1-flash-1214` | `2026-12-28T12-38-02-1b5d2c` | 11 (12) of 37 | 45 | $0.17 | 32 |
| `deepseek/deepseek-v4.1-flash-1214`, longer answers | `2026-12-28T13-27-43-9364e5` | 11 (13) of 37 | 47 | $0.14 | 22 |

None of them was clearly better than the current model, which found 12 and 12 for $0.16 a run. The last run was stopped after six of nine cases to stay within the budget, so its record still says `running`. DeepSeek lost the largest group of `codebase-conversion` in both runs. It has not been tried with the smaller groups.

**Next.** Defects of low severity stay in the report. Raise the precision in another way, such as a stricter check, and measure that in a new run. A person should check the drafts and add the missing labels. Also record why OpenRouter rejects a request, because the worker does not repeat such a request.

#### Grouped verification and prompt caching

**Status** — Three complete runs. Provisional.

In the runs above, verification sent 7.24 of 9.96 million input tokens, mostly the same code again for each claim. OpenRouter charged the full list price, so no provider reused any of it. `verdict-4` checks up to eight claims in one request, and requests mark the text that they share. `2026-12-30T06-13-20-e9cb28`, `2026-12-30T06-35-45-7ad4a1`, and `2026-12-30T06-44-43-440ea3` check all 110 candidates of `2026-12-28T13-50-17-3b61ad` again.

| Measure | `verdict-3` | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- | --- |
| Requests | 135 | 38 | 43 | 40 |
| Input tokens, in millions | 7.24 | 2.05 | 2.36 | 2.21 |
| Of these, reused | 0 | 0.77 | 0.98 | 0.82 |
| Cost | $0.78 | $0.21 | $0.23 | $0.23 |
| Confirmed, of 92 defects | 60 | 66 | 70 | 67 |
| Unresolved | 29 | 23 | 20 | 21 |
| Refuted | 3 | 3 | 2 | 4 |
| Still confirmed, of 33 real defects | 33 | 32 | 32 | 31 |
| Still confirmed, of 27 wrong or unhelpful claims | 27 | 23 | 25 | 25 |

The last two rows cover the 60 defects that `verdict-3` confirmed, so its own numbers are complete by definition, and some loss is expected from chance alone.

- **It costs 72% less.** Fewer requests save most of it. At list price without reuse, the runs would have cost $0.28 to $0.32. The runs started more than five minutes apart, so none reused the text of another.
- **The private endpoints reuse text.** Google answered all requests of these runs.
- **Known real defects survive.** The four that were missing in one of the runs became unresolved, not refuted, and each was confirmed in the other two.
- **It is not more precise.** Each run confirms 11 to 13 defects that `verdict-3` did not. A model read the 11 of the first run and took about six for real. A person has not checked this. So wrong claims get through about as often as before.
- **The verdicts vary a little.** 92 of the 110 claims got the same verdict in all three runs. `verdict-3` ran only once, so its own variation is unknown.
- **OpenRouter answers 402 without credit.** `2026-12-30T06-22-06-fbf091` and `2026-12-30T06-28-58-6f13fc` stopped in the third case for this reason, and are not counted. The worker records `rejected` and does not say why. The unexplained failure of `2026-12-28T14-06-19-b33d38` may have had the same cause, because OpenRouter also sends this answer while too many requests are running for the credit that is left.

#### Stricter checks and joined findings

**Status** — Three complete runs. Provisional.

A model read the 27 wrong or unhelpful claims that `verdict-3` confirmed. In most of them, nothing in the project can trigger the problem. Others are only advice, older than the change, intended, or need several rare failures at once. `verdict-5` therefore asks for the path of the trigger, its likelihood, the origin of the problem, and its harm, and [the worker applies the answers](architecture.md#what-a-confirmed-defect-needs). `duplicates-1` joins findings that [repeat each other](architecture.md#findings-that-repeat-each-other).

A run records the outcome of each claim apart from the claim that it repeats, so one run shows the effect of both. The rules were written after reading the same claims that will measure them, so a better result here does not show that they work on other pull requests.

`2026-12-30T06-59-37-fc6cc1`, `2026-12-30T07-10-55-6e154c`, and `2026-12-30T07-22-14-a9be55` check the same 110 candidates as the three runs above.

| Measure | `verdict-4`, three runs | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- | --- |
| Confirmed, of 92 defects | 66, 70, 67 | 60 | 59 | 59 |
| Unresolved | 23, 20, 21 | 26 | 27 | 27 |
| Refuted | 3, 2, 4 | 6 | 6 | 6 |
| Still confirmed, of 33 real defects | 32, 32, 31 | 30 | 29 | 32 |
| Still confirmed, of 27 wrong or unhelpful claims | 23, 25, 25 | 18 | 17 | 16 |
| Real, of the confirmed defects with a decision | 58%, 56%, 55% | 63% | 63% | 67% |
| Requests | 38, 43, 40 | 54 | 48 | 53 |
| Cost | $0.21, $0.23, $0.23 | $0.29 | $0.23 | $0.29 |

The outcomes are those before findings are joined. The share of real defects leaves out 11 to 13 confirmed defects per run that nobody decided about, so it is no precision of the whole pipeline.

- **Fewer wrong claims get through.** On average 17 of 27 stay confirmed, against 24 before. The ranges of the three runs do not overlap.
- **Most wrong claims still pass.** For nearly all of them, the model answers that the trigger is shown, the change caused it, and the harm is real. The questions help only when the model notices the problem.
- **Some real defects need a person.** On average 30 of 33 stay confirmed, against 32 before. The others became unresolved. None was refuted, and each was confirmed in at least one run.
- **Missing answers cost real defects.** Sometimes the model leaves all three answers empty for a defect, and the worker then treats a valid verdict as uncertain. This is why none of the four missing real defects of run 2 was confirmed.
- **Joining is cheap and changes little.** It joined three or four pairs per run for $0.005. On reading, all of them report the same problem. Only run 3 hid confirmed defects: two, of which one repeats a wrong claim and one a real one.
- **It costs about a fifth more.** More claims get a second assessment, and the answers are longer.
- **The verdicts vary more.** 75 of the 110 claims got the same verdict in all three runs, against 92 before.

#### Asking again about missing answers

**Status** — Three complete runs. Provisional.

After these runs, the worker was changed to ask once more if the answers about a confirmed defect are missing. The prompt stayed the same. `2026-12-30T07-33-59-a73ba5`, `2026-12-30T07-46-01-ea5d28`, and `2026-12-30T07-57-38-19506f` check the same candidates with this change.

| Measure | Before, three runs | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- | --- |
| Confirmed, of 92 defects | 60, 59, 59 | 54 | 56 | 59 |
| Unresolved | 26, 27, 27 | 29 | 26 | 25 |
| Refuted | 6, 6, 6 | 9 | 10 | 8 |
| Still confirmed, of 33 real defects | 30, 29, 32 | 30 | 32 | 30 |
| Still confirmed, of 27 wrong or unhelpful claims | 18, 17, 16 | 16 | 14 | 18 |
| Real, of the confirmed defects with a decision | 63%, 63%, 67% | 65% | 70% | 63% |
| Requests | 54, 48, 53 | 54 | 52 | 52 |
| Cost | $0.29, $0.23, $0.29 | $0.30 | $0.27 | $0.30 |

- **The change does what it should.** No real defect lost its confirmation because of missing answers. Before, this happened four times, all in run 2.
- **The totals did not clearly change.** On average 31 of 33 real defects and 16 of 27 wrong claims stay confirmed, against 30 and 17 before. That is less than the difference between two runs of the same code.
- **Compared with `verdict-4`, the effect holds.** In all six runs of `verdict-5`, fewer wrong claims are confirmed than in any run of `verdict-4`.
- **The remaining losses come from the answers themselves.** Seven times in three runs, a real defect became unresolved, three times because the model called its trigger unlikely. None was refuted.
- **One joined pair is doubtful.** Runs 1 and 3 join `apilix/151aa929/6` with `apilix/334aad61/5`. Both blame a local server that accepts requests from any origin, but only the second one says that a request can choose any folder to write to. In run 3, the report shows only the first one, so a known defect is hidden.
- **The verdicts vary a little less.** 83 of the 110 claims got the same verdict in all three runs, against 75 before.

#### Excerpts instead of full files

**Status** — Three complete runs of the search and three of the verification. Provisional.

Before this change, full files were about three quarters of the first message about a bundle. `candidates-6` and `verdict-6` show [excerpts of long files](architecture.md#excerpts-of-long-files) instead. The sizes below come from the nine pilot cases with their 38 bundles, without a request to a model.

| Measure | Full files | Excerpts |
| --- | --- | --- |
| Characters of all first messages, in millions | 2.42 | 1.56 |
| Share of the diffs | 18% | 29% |

- **The messages get 35% shorter.** Without the diffs and project files, which stay whole, they get 47% shorter. The cost falls by less, because answers cost the same.
- **Most earlier claims could still be made.** The excerpts show all lines that 95 of the 110 claims of `2026-12-28T13-50-17-3b61ad` cite, and 81 of the 96 of `2026-12-28T13-39-58-1a26b4`. The hidden ones include claims that match a label, so the search may miss some defects.
- **Checks see what a claim cites.** With the cited lines added, all 206 claims are complete.
- **What sizes cannot show.** Less code can make the model miss a guard or a caller, or help it to focus. The rules were also adjusted on these same cases.

The search ran in `2026-12-30T08-17-37-6ec7d6`, `2026-12-30T08-31-53-c4fa44`, and `2026-12-30T08-45-30-47ab93`.
| Search | `candidates-5`, two runs | `candidates-6`, three runs |
| --- | --- | --- |
| Labels found, without those that the first pilot run added | 19 and 22 of 37 | 17, 15, and 21 of 37 |
| The same with debatable matches | 19 and 26 of 37 | 19, 18, and 23 of 37 |
| High labels found | 8 and 9 of 12 | 7, 7, and 7 of 12 |
| Defects claimed | 82 and 92 | 79, 75, and 76 |
| Input tokens, in millions | 2.72 and 2.72 | 2.00, 1.99, and 1.96 |
| Cost | $0.37 and $0.37 | $0.25, $0.24, and $0.24 |

`2026-12-30T08-17-32-3b3633`, `2026-12-30T08-28-43-d89262`, and `2026-12-30T08-40-27-8691b7` verify the same 110 candidates as before.

| Verification | `verdict-5` with the second question | `verdict-6` |
| --- | --- | --- |
| Confirmed, of 92 defects | 54, 56, 59 | 63, 63, 59 |
| Still confirmed, of 33 real defects | 30, 32, 30 | 32, 33, 32 |
| Still confirmed, of 27 wrong or unhelpful claims | 16, 14, 18 | 21, 18, 18 |
| Input tokens, in millions | 2.60, 2.63, 2.71 | 1.86, 1.88, 2.18 |
| Cost | $0.30, $0.27, $0.30 | $0.22, $0.23, $0.25 |

- **The search probably finds less.** It found 18 labels on average instead of 20 or 21. The ranges overlap, and there are only two older runs, so chance is possible. All three runs missed the high label of `httpx-timeout`, which both older runs found, although the excerpt shows the methods involved.
- **The search costs a third less.** About a quarter comes from shorter messages and answers. The rest comes from text that requests share, which the older runs did not have.
- **Verification costs 19% less and confirms more.** More real defects stay confirmed, but also more wrong claims. The ranges of the wrong claims touch at 18.
- **The comparison with the labels hid the runs.** A model compared the claims of all five runs in one mixed list, without the name of the run. The results for the two older runs equal the earlier ones. The cases that finished last were compared later and were not hidden. No decisions about the new claims exist, so their precision is unknown.

The six runs cost $1.43.

#### Three looks, callers, notes, and before and after

**Status** — One complete run of the search, and one of the verification that is complete but for one claim. Provisional.

`candidates-7` shows whole files again, and [looks at each part three times](architecture.md#10-ai-review-pipeline). `verdict-7` asks what the code did before the change and what it does now. Both also see [callers](architecture.md#who-uses-the-changed-code) and notes from tools, and [files that a tool writes](architecture.md#files-that-a-tool-writes) are left out. All of this changed together, so the runs cannot show which part matters. To save money, each was measured once, and a single run says little.

`2026-12-30T09-28-46-733eae` searched. A model compared its claims with the labels in one list with those of two older runs, without the name of the run. It counted `2026-12-30T08-31-53-c4fa44` as 17 labels, two more than before, so this comparison may be slightly generous.

| Search | `candidates-5`, two runs | `candidates-6`, three runs | `candidates-7`, one run |
| --- | --- | --- | --- |
| Labels found, without those that the first pilot run added | 19 and 22 of 37 | 17, 15, and 21 of 37 | 22 of 37 |
| High labels found | 8 and 9 of 12 | 7, 7, and 7 of 12 | 8 of 12 |
| Defects claimed | 82 and 92 | 79, 75, and 76 | 105 |
| Input tokens, in millions | 2.72 and 2.72 | 2.00, 1.99, and 1.96 | 3.73 |
| Of these, reused | none | 0.68 on average | 2.19 |
| Cost | $0.37 and $0.37 | $0.25, $0.24, and $0.24 | $0.33 |

`2026-12-30T09-46-26-029b02` verified the same 110 candidates as before. One of them, a wrong claim about `package-lock.json`, could not be checked, because this file is no longer reviewed. The tool therefore calls the run incomplete.

| Verification | `verdict-5` with the second question | `verdict-6` | `verdict-7`, one run |
| --- | --- | --- | --- |
| Confirmed, of 92 defects | 54, 56, 59 | 63, 63, 59 | 61 |
| Still confirmed, of 33 real defects | 30, 32, 30 | 32, 33, 32 | 33 |
| Still confirmed, of 27 wrong or unhelpful claims | 16, 14, 18 | 21, 18, 18 | 14 |
| Real, of the confirmed defects with a decision | 65%, 70%, 63% | 60%, 65%, 64% | 70% |
| Cost | $0.30, $0.27, $0.30 | $0.22, $0.23, $0.25 | $0.22 |

- **The search is back at the level of full files, not above it.** It found as many labels as the better run of `candidates-5`, and more than any of `candidates-6`. It also makes more claims, and nobody has decided how many of them are true.
- **Verification has the best result so far.** It is the first run that keeps all real defects, and no run confirmed fewer wrong claims. It is also only one run on claims that the prompts were written with, and `verdict-5` reached 14 once too.
- **More text costs less than expected.** The second and third look reuse most of their text. A pull request now costs about $0.06, with $0.05 before.
- **Five labels were never found** in any of these six searches: `codebase-conversion-4` and `-12`, `disaster-ninja-1`, and `techdebt-mcp-1` and `-2`.

**A second model.** `2026-12-30T09-40-57-954486` let Claude Sonnet 5.6 check serious and uncertain defects again. OpenRouter stopped accepting requests in the second case, probably because the open requests could have cost more than the credit that was left. Until then, Sonnet had assessed 18 claims in five requests for $0.37, more than Haiku needs for all 110 claims.

| First verdict | Claims | Afterwards |
| --- | --- | --- |
| Valid | 6, of which 4 are known to be real | All stayed valid |
| Uncertain | 12, of which 3 are known to be wrong | 9 stayed open, 2 were refuted (one known to be wrong), 1 was confirmed |

It took nothing real away, but settled little for its price. It therefore now sees [only critical and high defects](architecture.md#a-second-model-for-serious-defects) with shorter messages, and stays off by default. This version was not measured.

**Linters.** On the nine cases, Ruff and Biome said one thing about an added line, a missing dependency of a React hook. It matches no label.

The three runs cost $0.95 together.

#### Martian's public benchmark

On 2026-12-30, the whole pipeline (`candidates-7`, `verdict-7`, Claude Haiku 5.5, no second model) reviewed the 50 pull requests of [Martian's offline benchmark](https://github.com/withmartian/code-review-benchmark) at `2fe7cc4`. Nobody had used these pull requests to write our prompts. It is one run.

Martian's own code and prompts did the scoring, with GPT-6.2 Sol, one of the judges that also scored the other tools. Martian says that people checked the expected findings. The rule was set before the result was known: only confirmed defects count as reported.

| Tool, judged by GPT-6.2 Sol, Core profile | Precision | Recall | F1 |
| --- | --- | --- | --- |
| Cubic v2, the best of 28 | 58.6% | 60.1% | 59.4 |
| Cursor Bugbot | 53.1% | 43.7% | 47.9 |
| GitHub Copilot v2 | 32.2% | 62.7% | 42.6 |
| Claude Code | 36.7% | 41.1% | 38.8 |
| **Slopslap, rank 24 of 28** | **33.8%** | **31.0%** | **32.3** |
| CodeRabbit | 21.4% | 60.1% | 31.6 |

Drawing the 50 pull requests again at random gives an F1 between 26 and 39 for Slopslap in 95% of the cases. The order of the tools near it is therefore not certain.

**Where the 158 expected findings went.** Claude Haiku 5.5 judged all 487 claims for this table, because it costs less. It agreed with GPT-6.2 Sol on 733 of 744 pairs.

| Result | Expected findings |
| --- | --- |
| Reported as a confirmed defect | 51 |
| Found, but shown only as a question for a person | 33 |
| Found, but refuted by the check | 8 |
| Found, but shown only as an advisory | 1 |
| Never claimed | 65 |

- **The search finds as much as the best tools.** 93 of 158 are 59%.
- **The check loses almost half of that.** Of the 12 critical findings, 6 ended as a question, 3 were never claimed, and 3 were reported. On the pilot, the check seemed to keep every real defect, but those claims had been chosen because an earlier check confirmed them.
- **Showing the questions as defects does not help.** Of 243 open defects, 45 match an expected finding. With everything that the comment shows, recall is 54%, precision 20%, and F1 30.
- **It cost $3.78**, about $0.08 for each pull request: $2.56 for the search and $1.22 for the check.

Limits: a correct finding that is not on Martian's list counts as wrong, for every tool. Three of the five projects are mainly written in Java, Go, or Ruby, and Slopslap follows imports only in TypeScript, JavaScript, and Python. The other tools were run by Martian earlier in the year. Models may know these public pull requests from their training. The check of one pull request with 106 files was interrupted by the credit limit. Its last 3 of 41 claims were checked later, and not compared with the others for repetitions.

#### A check that looks up names

`verdict-8` changes the check because of the result above. It found more real defects at the same precision.

To find out why the check loses real defects, we read its answers on 25 of the 50 pull requests, together with the expected findings. The other 25 stayed unread, so that a run on them was a fair test. In the 25, the check left 120 defects open, and 20 of them match an expected finding. What we saw:

- **The answer was often elsewhere in the code.** Many open questions ask what a function returns or who calls it. The check could only choose files by their names, and in Java, Go, and Ruby it was offered none. There, 39 of 44 open claims ended after one assessment.
- **It asked about things that nobody has to look up**, such as whether a behavior was intended or how a known library works.
- **It called defects older than the change**, although the change had added those lines. Of the 28 refuted defects, 11 match an expected finding.

Now an uncertain check can [name functions and classes](architecture.md#names-that-a-check-looks-up), which the worker looks up, and files in all languages can be chosen. The prompt says when a claim is not uncertain, and asks for the old line before it accepts that a defect is older.

A test without a model took the names in the saved questions and looked them up. It found new code for 89 of the 120 open defects, and for 15 of the 20 that match an expected finding. This says that the check gets more to read, not that it judges better.

**Result on the other 25 pull requests.** On 2026-12-30, `verdict-8` checked the same 233 claims that `verdict-7` had checked. It is one run. Claude Haiku 5.5 had already compared every claim with the expected findings, so both checks are scored by the same judgments.

| Confirmed defects | `verdict-7` | `verdict-8` |
| --- | --- | --- |
| Precision | 36.9% | 37.1% |
| Recall | 30.0% | 41.2% |
| F1 | 33.1 | 39.1 |
| Expected findings reported, of 80 | 24 | 33 |
| Wrong reports | 41 | 56 |
| Defects left open, and how many match an expected finding | 123 (25) | 68 (15) |
| Defects refuted, and how many match an expected finding | 20 (3) | 52 (5) |
| Claims with a second assessment | 38 | 102 |
| Input and output tokens of the check | 3.7 and 0.26 million | 7.4 and 0.61 million |

- **The gain is probably real, but its size is uncertain.** Drawing the 25 pull requests again at random gives a difference in F1 between 1 and 12 in 95% of the cases.
- **The precision did not improve.** The check confirms more, and right as often as before.
- **It uses twice as many tokens.** At list prices without caching, that is about two cents more for each pull request.

Limits: `verdict-7` ran through OpenRouter and `verdict-8` through Claude Code 2.1.358 with the same model, because no credit was left. Different defaults, such as how long the model thinks, may explain a part of the difference. The scores do not come from a judge that also scored the other tools, so they give no new rank.

#### Claude Opus 5.6 as the check

On 2026-12-30, Claude Opus 5.6 with medium effort checked the same 233 claims of the same 25 pull requests, with `verdict-8` and through Claude Code. The search is still from Claude Haiku 5.5. It is one run, scored in the same way.

| Confirmed defects | Haiku 5.5 | Opus 5.6 |
| --- | --- | --- |
| Precision | 37.1% | 41.5% |
| Recall | 41.2% | 33.8% |
| F1 | 39.1 | 37.2 |
| Expected findings reported, of 80 | 33 | 27 |
| Wrong reports | 56 | 38 |
| Defects refuted, and how many match an expected finding | 52 (5) | 76 (10) |
| Check at list prices, with the caching that happened | about $0.03 for each pull request | about $1.00 |

**The larger model is stricter, not better at this task.** It reports fewer wrong defects, but it also refutes or leaves open more expected ones. Drawing the pull requests again at random gives a difference in F1 between -9 and +4 in 95% of the cases, and in recall between -13 and -3. The gain in precision is not certain. We keep Haiku for the check.

This says nothing about Opus as the search. The limit of the plan stopped the run after 9 pull requests. The other 16 were checked again from the start when the limit ended, and unfinished answers were not used. Haiku ran with the default effort of Claude Code.

#### What the wrong reports are

On 2026-12-31, `verdict-8` with Haiku also checked the 254 claims of the 25 development pull requests. There, the gain was smaller than on the other 25. **Over all 50, F1 went from 33.1 to 36.6**, which is the better estimate:

| Confirmed defects | Development | Held out | All 50 |
| --- | --- | --- | --- |
| Precision, `verdict-7` to `verdict-8` | 31.8% to 29.6% | 36.9% to 37.1% | 34.0% to 33.0% |
| Recall | 34.6% to 41.0% | 30.0% to 41.2% | 32.3% to 41.1% |
| F1 | 33.1 to 34.4 | 33.1 to 39.1 | 33.1 to 36.6 |

Drawing the 50 pull requests again at random gives a gain in F1 between 0 and 7 in 95% of the cases.

On the development half, 76 of 114 confirmed defects match no expected finding. A model (Claude) sorted them, and compared more than half of them with the code. No person has checked this.

| What it is | Reports |
| --- | --- |
| Real problem that is not on Martian's list, such as a missing import of `prisma` that breaks Salesforce | 28 |
| True, but minor or unlikely, such as an error message that is not logged | 37 |
| The change does this on purpose, such as a renumbered exit code | 9 |
| On the list, but the judge did not see it | 2 |

- **The check rarely gets the facts wrong.** We found no report among them whose code does not exist or does not do what the report says. It misjudges what is worth a report.
- **Some reports repeat each other.** At least six pairs have the same cause, and the comparison of findings joined only one.
- **Simple filters do not help.** Without defects of low severity, precision over all 50 rises to 38.9%, but recall falls to 32.3% and F1 to 35.3. Without claims that needed a second assessment, F1 is 36.2.
- **Most missing findings were never claimed.** Of the 93 expected findings that are not reported, about 65 never came up in the search.

#### What the search does not find

Of the 78 expected findings of the 25 development pull requests, 32 are reported, 17 were claimed but not confirmed, and 29 were never claimed. The same model compared these 29 with the code. No person has checked this.

| Why it is missing | Findings |
| --- | --- |
| The problem is in the shown code, and the search passed over it, such as a connection that still uses the old access token after a refresh | 9 |
| It needs knowledge of a library or language, such as `include_` methods in a Rails serializer that must end with `?` | 6 |
| It is about tests or release notes, which the instructions do not ask for | 5 |
| The expected finding looks wrong, or the change did not cause it | 9 |

- **Missing context is not the cause.** All changed files were reviewed, and hidden credentials covered none of the 29 places.
- **Some expected findings look wrong.** One says that `hash()` of project IDs differs between processes, but Python only randomizes the hash of text, and these IDs are numbers. Another reports `HttpResponse` objects that the change removes. The scores still count them, as they do for other tools.
- **The check loses as much as the search could gain.** 15 of the 29 are defects that the search could have found, against 17 that it found and the check did not confirm.

#### A search that is told more

`candidates-8` names more things to look at in the second look: renewed values, effects that run before their condition, unreachable branches, names that must match, and the rules of libraries. The ideas come from the missed findings of the development half, so only the held-out half can judge them. It is not fully clean either, because earlier versions were compared on it.

On 2026-12-31, both versions searched and checked the 25 held-out pull requests through Claude Code with Haiku, one run each. The first column is the earlier run through OpenRouter, with the same check:

| Held out | `candidates-7`, OpenRouter | `candidates-7`, Claude Code | `candidates-8`, Claude Code |
| --- | --- | --- | --- |
| Expected findings that the search claimed | 55.0% | 61.3% | 66.2% |
| Precision of confirmed defects | 37.1% | 30.2% | 32.7% |
| Recall | 41.2% | 36.2% | 43.8% |
| F1 | 39.1 | 33.0 | 37.4 |
| Claims | 233 | 352 | 346 |
| Input tokens of the search | not compared | 12.8 million | 13.3 million |

- **The new instructions stay.** In the same setup, F1 is 4.4 points higher for 4% more input. This is not certain: drawing the pull requests again gives a difference between -2.1 and 11.6.
- **They do not beat the earlier run.** Over all 50 pull requests, F1 is 36.6 in both, with more found (46.8% against 41.1%) and less precision (30.1% against 33.0%).
- **The way to the model matters as much as the prompt.** Through Claude Code, the same instructions gave half as many claims again, and F1 was 6 points lower. One run each cannot tell how much of this is chance. Compare only runs that use the same way.

The judge was Haiku through Claude Code. It agreed with the earlier judge on 119 of 120 pairs.

#### Where the check loses real defects

In the run with `candidates-8`, the search claimed 56 expected findings of the development half, and the check did not confirm 17 of them as defects. A model (Claude) compared them with the recorded answers and the code. No person has checked this.

| Why | Findings |
| --- | --- |
| The check judged wrongly, such as calling a tag name older that this change adds | 5 |
| It depends on code or tools that the check did not see, such as a caller elsewhere | 4 |
| The problem is proven, but the check calls its trigger unlikely, so a person must decide | 3 |
| It was reported as an advisory, such as dead code | 3 |
| The check followed our rules, but Martian counts it, such as a defect in code that only moved | 2 |

**No simple rule on the saved answers helps.** Each of these would also confirm claims of this kind, over all 50 pull requests:

| Also confirm | Claims | Match an expected finding | F1 (36.6 now) |
| --- | --- | --- | --- |
| Open, unlikely trigger | 34 | 9 | 36.0 |
| Open, unknown trigger | 23 | 6 | 36.7 |
| Refuted as older, although the claim cites an added line | 14 | 4 | 36.5 |
| Refuted because nobody is harmed | 43 | 6 | 35.1 |
| Advisories about dead code | 49 | 7 | 34.7 |

Each group holds about as many real findings per claim as the confirmed defects do, or fewer. So the check must judge better, not only more or less strictly.

#### A check that gives a priority

`verdict-9` explains better when a problem is older than the change, and gives each defect a priority from 1 (nobody would notice) to 5 (an ordinary use fails). On 2027-01-01, it checked the same 745 claims of `candidates-8` as `verdict-8`, through Claude Code with Haiku, one run each:

| Confirmed defects | Development | Held out | All 50 |
| --- | --- | --- | --- |
| F1 with `verdict-8` | 35.9 | 37.4 | 36.6 |
| F1 with `verdict-9` | 35.4 | 39.4 | 37.2 |
| F1 with `verdict-9`, priority 3 or higher | 35.5 | 37.5 | 36.5 |
| F1 with `verdict-9`, priority 4 or higher | 24.4 | 32.0 | 28.2 |

- **Neither change clearly helps.** The differences from `verdict-8` are within what chance explains: between -4.1 and 4.0 for a priority of 3 or higher, which is the best limit on the development half.
- **The priority orders defects, but cannot filter them.** Of the confirmed defects, 20% match an expected finding at priority 2, 30% at 3, 37% at 4, and 56% at 5. A limit removes too many real ones. So the worker records the priority and does not use it.

### Documentation progress

- [x] Section 1 — Hybrid evaluation protocol approved. Judge validation and thresholds remain pending.
- [x] Section 2 — Smoke, development, and final benchmarks approved. Dataset admission and sample sizes remain pending.
- [x] Section 3 — Registered ten planned experiment groups and the required run fields. Only pilot runs of EXP-001 and EXP-002 exist.
- [x] Section 4 — Comparison controls, measurements, and selection rules approved.
- [x] Section 5 — Context ablation procedure approved. Measurements remain pending.
- [x] Section 6 — Evidence requirements documented. The first pilot runs are provisional and inconclusive.
- [x] All six sections approved on 2026-12-20. Final runs and model selection remain pending.
