# Slopslap AI Research

**Working title** — Cost-Efficient and Uncertainty-Aware Finding Verification for LLM-Based Code Review

**Document status** — Approved

**Approved comparison for Section 13** — [Three baselines and two candidate approaches](#81-configurations) will be evaluated. No production model has been selected.

## 1. Abstract

**Research status** — Planned. Only [provisional pilot runs](experiments.md#63-first-pilot-runs) exist.

Slopslap will investigate whether two changes to AI-assisted pull request review can reduce inference cost and latency while preserving precision, recall, and critical defect recall. A risk classifier would guide how much review effort each change receives. A finding verifier would assess whether the available evidence supports each candidate finding before publication.

The study draws on the [optional LLM-based review filter in Alibaba OpenCodeReview](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/agent.go#L1898-L2021). Slopslap will first compare the same review pipeline with and without LLM verification on independently labeled changes. The verified MVP pipeline will then serve as the baseline for evaluating each component separately and in combination. Fine-tuning is one candidate approach. The study will also evaluate alternatives that require no training.

Evaluation will track defect detection, token use, inference cost, and latency under the [AI quality criteria](requirements.md#47-ai-quality). Separate review sessions will assess whether developers spend less [active time verifying changes](product.md#10-success-metrics). Model selection and deployment decisions depend on the evidence from these evaluations.

## 2. Background

**Research priority** — Approved. Study the Finding Verifier first. Investigate the Risk Classifier after establishing the verification baseline.

### 2.1 What existing systems verify

At commit fcfc49c, Alibaba OpenCodeReview's [optional review filter](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/agent.go#L1898-L2042) collects candidate comments for a group of files. It supplies the group's diff and candidate comments to an LLM and uses the returned selections to remove comments. Keeping a comment tells us how the filter behaved. Its correctness still requires independent assessment.

Atlassian's [RovoDev Code Reviewer study, Section 3](https://arxiv.org/html/2601.01129v1#S3) describes separate checks for factual correctness and actionability. An LLM evaluates whether a comment aligns with the change. A ModernBERT-based component assesses whether the comment offers actionable guidance. A clear recommendation can still rest on a false claim.

### 2.2 Why verification comes first

The Finding Verifier evaluates a candidate after generation. The Risk Classifier would change how much review effort a change receives before candidates are generated. Changing both at once would make it harder to determine whether a missed defect was never identified or was identified and then suppressed.

For Slopslap, the first question is whether the available evidence supports a specific claim about a particular revision. The [verification requirements](requirements.md#35-finding-verification) distinguish supported, refuted, and unresolved claims. Reviewer acceptance and the usefulness of a suggested fix are separate signals.

A verifier can reject an incorrect finding or suppress a correct one. It cannot recover a defect for which the reviewer generated no candidate. The study therefore needs both candidate-level assessment and end-to-end defect recall, as specified in the [quality criteria](requirements.md#47-ai-quality). Whether a lightweight verifier can preserve detection quality at lower cost remains an open question.

## 3. Problem Statement

**Research scope** — Approved. Evaluate defect verification first. Study the quality of [Code Slop advisories](requirements.md#fr-review-002--report-code-quality-concerns-as-advisories) separately, with its own labeling criteria. Both categories remain in the product scope.

An LLM reviewer can report a defect that the code contradicts or that the available evidence cannot establish. A second LLM call adds inference cost and can still accept an unsupported claim or suppress a genuine defect.

The primary study asks whether a lightweight verifier can reduce the cost of checking candidate defects relative to the MVP's LLM verifier while preserving end-to-end precision, recall, and critical defect recall. The verifier receives the claim, the relevant code for the reviewed revision, and available supporting evidence.

The assessment distinguishes evidence that supports the claim (Valid), evidence that refutes it (Invalid), and insufficient or conflicting evidence (Uncertain). For example, two requests observed after a double click establish that the client submitted twice. Whether the server created two orders remains uncertain until the server's behavior is established.

A separate study will examine maintainability concerns such as unnecessary abstractions. Pooling those judgments with defect labels would make it difficult to tell whether an improvement came from detecting incorrect behavior or from matching reviewers' design preferences.

## 4. Related Work

### 4.1 Filtering and verifying review comments

The systems in [Section 2.1](#21-what-existing-systems-verify) illustrate two distinct decisions. Alibaba OpenCodeReview selects comments to remove. Atlassian's RovoDev evaluates factual alignment and actionability separately. A decision to retain a comment, a judgment that it is useful, and evidence that a defect exists answer different questions.

[CRJudgeBench and Sentinel](https://arxiv.org/abs/2609.37216) study whether individual review comments make technically correct claims that apply to the code under review. Sentinel retrieves evidence from the repository before judging the claim. This task starts with a supplied comment, so its accuracy alone cannot establish how many defects an entire review pipeline missed.

[CIVER](https://arxiv.org/html/2610.36010v1#S4.S3) tests how a reviewer's assessment changes after a targeted repair, an unrelated edit, or a behavior-preserving transformation. Its verifier learns from valid and invalid critiques. This design examines whether the assessment responds to the suspected cause of a defect. The two training labels do not independently identify cases where the evidence is insufficient.

### 4.2 Model cascades and confidence calibration

[FrugalGPT](https://arxiv.org/abs/2305.05176) studies how to combine language models with different costs and capabilities. In a cascade, an early stage can resolve a request or pass it to a later stage. The cost of a later call adds to the work already performed. The savings therefore depend on how often escalation occurs and how much each stage costs.

[Guo et al.](https://proceedings.mlr.press/v70/guo17a.html) evaluated how closely model confidence tracked observed correctness on image and document classification tasks. Their findings motivate checking calibration before using a score to decide which claims need further review. Their experiments do not establish a reliable threshold for code review.

These studies address distinct tasks. The available evidence does not establish whether selectively escalating uncertain defect claims will preserve end-to-end recall at lower cost in Slopslap.

## 5. Research Gap

**Status** — Approved

The studies reviewed in [Section 4](#4-related-work) examine factual correctness, specialized verifiers, and cost-aware model cascades. They leave a practical question open for Slopslap. How much can a lightweight verifier reduce the cost of checking candidate defects while preserving end-to-end defect detection quality?

The study will compare replacing the LLM verifier with a lightweight model and escalating only uncertain cases to a larger LLM. Both approaches must account for the cost and latency of all verification calls. A cheaper first assessment may yield little overall saving if many findings require a second assessment.

The study will also examine whether either approach preserves precision, recall, and critical defect recall under the [AI quality criteria](requirements.md#47-ai-quality). A stricter filter may remove false positives while also suppressing genuine defects. Unresolved findings may also shift work back to developers. Separate observations of [human verification time](product.md#10-success-metrics) will assess whether reviewers spend less time reaching a decision.

## 6. Research Questions

**Status** — Approved

RQ2 and RQ3 are the primary questions for defect verification. RQ1 establishes the baseline, RQ4 examines the effect of context, and RQ5 evaluates the impact on developers. The Risk Classifier remains a separate research track.

### RQ1 — Verification effectiveness

How does adding LLM-based verification change the precision and recall of an unfiltered LLM reviewer?

Compare the same candidate findings before and after verification on independently labeled changes. Report precision, recall, F1, and critical defect recall. Distinguish defects missed during generation from genuine findings suppressed during verification.

### RQ2 — Lightweight model effectiveness

Can a lightweight verifier reduce inference cost and latency while preserving the defect detection quality of LLM-based verification?

Compare the lightweight verifier with the MVP's LLM verifier on the same candidates. Measure cost and latency alongside end-to-end precision, recall, F1, and critical defect recall.

### RQ3 — Cascaded verification

How does referring uncertain findings to a larger LLM affect verification quality, inference cost, and latency?

Compare the cascade with each standalone verifier. Report the share of candidates escalated, the share left unresolved, and the effect on precision, recall, and critical defect recall. Include both stages when calculating total inference cost and latency.

### RQ4 — Context sensitivity

How do the amount and type of code context affect verification accuracy and inference efficiency?

Hold the candidate findings and verifier fixed while varying the evidence supplied. Candidate inputs include the diff, surrounding function, related functions, cross-file dependencies, and available requirements. Compare classification accuracy, token use, cost, and latency. Record when a source of context is unavailable.

### RQ5 — Human verification effort

How does Slopslap affect the time developers spend assessing findings and validating changes?

Compare developers' existing workflow with a Slopslap-assisted workflow on comparable tasks. Measure median [active person-minutes per pull request](product.md#10-success-metrics), decision accuracy, and missed defects. Report time spent investigating unresolved findings as part of the total.

Apply the [AI quality criteria](requirements.md#47-ai-quality) to end-to-end comparisons. These questions define what to measure. The hypotheses and experimental design will specify expected effects and how to test them.

## 7. Hypotheses

**Status** — Approved for testing. All six predictions remain untested.

| ID | Question | Prediction |
| --- | --- | --- |
| H1 | RQ1 | Adding LLM verification to the unfiltered review increases precision while preserving recall and critical defect recall. |
| H2 | RQ2 | A lightweight verifier reduces both inference cost and verification latency relative to the MVP's LLM verifier while meeting the quality criteria. |
| H3a | RQ3 | The cascade reduces total inference cost relative to LLM-only verification while meeting the quality criteria. Total cost includes the lightweight assessment and every escalation. |
| H3b | RQ3 | The cascade improves end-to-end defect recall relative to lightweight-only verification while preserving precision. |
| H4 | RQ4 | Adding relevant context beyond the diff improves verification accuracy. Successive additions yield smaller gains in accuracy per additional input token. |
| H5 | RQ5 | Compared with their existing workflow, developers using verified Slopslap findings spend fewer median active person-minutes per pull request while maintaining decision accuracy and missing no more defects on comparable tasks. |

Evaluate H3a and H3b independently. A cascade may outperform the lightweight verifier on recall without saving money relative to the LLM verifier. For H4, report the effect of each context addition so that an overall accuracy gain cannot conceal a decline at an intermediate step.

Apply the [quality criteria](requirements.md#47-ai-quality) to every end-to-end comparison. Define the comparison methods, thresholds, and evidence requirements using development data before final testing. Insufficient evidence leaves a hypothesis unresolved.

## 8. Baseline Approaches

**Status** — Approved for comparison. Model selection and experimental results remain open.

### 8.1 Configurations

All five configurations start with the same candidate defect findings. The baselines establish the effect of verification and the performance of a lightweight model before task-specific training.

| ID | Configuration | Treatment of each candidate |
| --- | --- | --- |
| B1 | Unfiltered LLM review | Retain the original finding without a verification step. |
| B2 | LLM verification | Apply the MVP verification policy. This is the primary quality and cost reference. Alibaba OpenCodeReview informed its design. |
| B3 | Zero-shot lightweight verification | Prompt a pretrained lightweight model without task-specific fine-tuning or labeled examples in the prompt. |
| P1 | Fine-tuned lightweight verification | Evaluate the lightweight model after task-specific fine-tuning. |
| P2 | Cascaded verification | Start with P1. Only uncertain cases may receive one additional LLM assessment under [FR-VERIFY-002](requirements.md#fr-verify-002--resolve-uncertainty-with-one-additional-round). Keep unresolved cases visible for human review. |

### 8.2 Planned comparisons

| Comparison | Question addressed |
| --- | --- |
| B1 vs. B2 | How does verification affect precision, recall, and critical defect recall (RQ1, H1)? |
| B2 vs. B3 | How close does the zero-shot model come to the MVP verifier in quality, cost, and latency (RQ2)? |
| B3 vs. P1 | What incremental benefit does task-specific fine-tuning provide (RQ2)? |
| B2 vs. P1 | Does the fine-tuned verifier reduce cost and latency while meeting the quality criteria (RQ2, H2)? |
| B2 vs. P2 | Does selective escalation reduce total cost while preserving quality (RQ3, H3a)? |
| P1 vs. P2 | Does escalation improve recall while preserving precision (RQ3, H3b)? |

### 8.3 Comparison controls

Hold the dataset version, evaluation split, candidate findings, initial code context, reference labels, and scoring rules constant. Vary context separately for RQ4. Account for retrieval, retries, and escalation when reporting cost and latency. Retain independently labeled defects missed by the generator in the denominator for end-to-end recall.

For B3 and P1, use the same starting checkpoint and input format wherever supported. If the chosen model cannot perform zero-shot classification, document a compatible control before testing. A comparison across different model families cannot isolate the effect of fine-tuning.

Apply the [comparison requirements](requirements.md#fr-eval-004--compare-pipeline-configurations) and [quality criteria](requirements.md#47-ai-quality) to each applicable comparison. Evaluate human effort separately under RQ5.

## 9. Proposed Approach

**Status** — Approved for experimentation. Start with binary classification and compare it with three-class classification if independent annotations support an Uncertain class. Model selection, decision thresholds, and results remain open.

### 9.1 Verification workflow

Evaluate both classification strategies within [P1 and P2](#81-configurations). Keep the candidate generator fixed so changes in its output cannot explain differences between verifiers.

1. Assess each candidate defect against the evidence available for the reviewed revision.
2. Forward supported findings for reporting and suppress refuted claims. Keep unresolved cases separate from confirmed defects.
3. In P1, send unresolved cases to human review. In P2, seek the missing context and allow at most one additional LLM assessment under [FR-VERIFY-002](requirements.md#fr-verify-002--resolve-uncertainty-with-one-additional-round). If the evidence remains insufficient or the extra assessment cannot run, retain the unresolved status.

### 9.2 Evidence available to the verifier

Each input identifies the claim, file path, affected location, language, and diff. Depending on the context condition in RQ4, it may include the surrounding function, related code, cross-file dependencies, requirements, and supporting evidence. Record which inputs were available to each stage. Exclude reference labels, later fixes, and information unavailable at review time from model inputs.

For example, a nullable parameter and a call to a method on that parameter do not establish that the call can receive a null value. A guard before the call could refute the claim. If the relevant control flow is missing, the supplied evidence may be insufficient.

### 9.3 Classification strategies

| Strategy | Training labels | Decision rule |
| --- | --- | --- |
| Binary with abstention | Valid, Invalid | Estimate the probability of validity. Below the lower threshold, return Invalid. Above the upper threshold, return Valid. Abstain as Uncertain within the remaining interval. |
| Three-class | Valid, Invalid, Uncertain | Predict Uncertain directly when the evidence is insufficient or conflicting. Evaluate all three outcomes against independent annotations. |

A binary abstention records low confidence. An Uncertain reference label describes the evidence available to an assessor. Keep these signals separate. A reviewer may have enough evidence to decide even when the model abstains. Conversely, a confident model may overlook missing evidence.

### 9.4 Fair comparison

- Use the same independently labeled evaluation cases and initial evidence for both strategies. Train the binary classifier on determinate examples only. Keep insufficient-evidence cases in the evaluation set and report training counts by class.
- Assess calibration on development data. Select thresholds and freeze decision rules before evaluating the held-out test set. Do not derive reference labels from model confidence.
- Measure precision and recall for identifying insufficient evidence, alongside the fraction of cases the lightweight model resolves and its error rate on those decisions. Compare error rates at similar coverage where feasible.
- For P2, report escalation and unresolved rates separately. Include retrieval and second-stage costs when comparing total inference cost and latency. Apply the [end-to-end quality criteria](requirements.md#47-ai-quality) to both strategies.
- If the dataset cannot support reliable three-class labels, document the limitation and leave the comparison pending. Do not relabel ambiguous cases as Invalid.

## 10. Model Selection

### 10.1 Training resources

**Resource policy** — Approved. Use the local NVIDIA GeForce RTX 4060 (8,188 MiB of reported GPU memory) as the primary environment for offline experiments. Consider a cloud GPU only when a measured local constraint prevents a planned comparison or makes it impractical. This policy applies to research. [ADR 0002](adr/0002-use-openrouter-for-mvp-inference.md) governs MVP inference.

**Feasibility** — Pending Validation. For each candidate, record the checkpoint revision, training method, numerical precision, input length, batch size, peak GPU memory, and throughput. Estimate the duration of a full run from a representative pilot. A model's published context window does not establish the sequence length that can be used for local training.

Before moving a run to cloud hardware, document the limiting factor, the effect of reducing local resource use on comparability, and the estimated cloud cost. If truncation would remove evidence required for RQ4, record the resulting coverage gap. Do not silently compare configurations that received different evidence.

**Open choices** — Exact training configurations, cloud provider, and spending limits remain TBD.

### 10.2 Model candidates

**Status** — Approved for offline comparison. Training feasibility, verification quality, and production suitability remain unverified. The links below identify the revisions inspected during selection. Record the actual revision used in each experiment.

| Candidate | Role | Published input limit | Planned comparison |
| --- | --- | --- | --- |
| [Microsoft CodeBERT-base](https://huggingface.co/microsoft/codebert-base/tree/3b0952feddeffad0063f274080e3c23d75e7eb39) | Encoder classification baseline | [512 tokens](https://huggingface.co/microsoft/codebert-base/blob/3b0952feddeffad0063f274080e3c23d75e7eb39/tokenizer_config.json) | Train a classification head with the encoder frozen, then compare with full fine-tuning. |
| [Qwen3-0.6B](https://huggingface.co/Qwen/Qwen3-0.6B/tree/c1899de289a04d12100db370d81485cdf75e47ca) | Small general-purpose decoder | [32,768 tokens](https://huggingface.co/Qwen/Qwen3-0.6B/blob/c1899de289a04d12100db370d81485cdf75e47ca/README.md) | Compare zero-shot classification with low-rank adaptation (LoRA). |
| [Qwen2.5-Coder-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct/tree/2e1fd397ee46e1388853d2af2c993145b0f1098a) | Code-specialized instruction-following decoder | [32,768 tokens](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct/blob/2e1fd397ee46e1388853d2af2c993145b0f1098a/README.md) | Compare zero-shot classification with LoRA on a quantized base model (QLoRA). |

**Comparison controls**

- Use B3 and P1 within each Qwen checkpoint. Match inference precision, prompt format, and decoding settings where possible. Record any differences that could affect attribution.
- CodeBERT's frozen-encoder baseline requires labeled examples to train its classification head. Report it separately from B3. Comparing the two CodeBERT runs tests the effect of updating the encoder.
- For a direct comparison, give all three models the same evidence that fits each tokenizer's input budget. Evaluate longer contexts separately under RQ4 and report excluded or truncated cases. Differences across model families cannot isolate the effect of architecture, specialization, or training method.
- Evaluate the cascade under P2 using the same lightweight checkpoint as its corresponding P1 run. No model is selected for deployment by this comparison alone.

**License review** — The inspected [Qwen3 license](https://huggingface.co/Qwen/Qwen3-0.6B/blob/c1899de289a04d12100db370d81485cdf75e47ca/LICENSE) and [Qwen2.5-Coder license](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct/blob/2e1fd397ee46e1388853d2af2c993145b0f1098a/LICENSE) specify Apache 2.0. Microsoft's [CodeBERT source repository](https://github.com/microsoft/CodeBERT/blob/master/LICENSE) lists MIT. The terms covering commercial use and redistribution of the CodeBERT weights remain unconfirmed.

## 11. Methodology

### 11.1 Study design

Compare defect verification methods using the [five configurations](#81-configurations) and the controls in Section 8.3. The unit of assessment is a claim about a specific revision. Measure end-to-end recall against independently identified defects, including those for which the generator produced no candidate.

1. Prepare and validate independently sourced changes, candidate findings, and reference labels. Record which evidence was available at review time.
2. Establish baseline performance on development data. Train the selected lightweight models, calibrate scores, and choose decision thresholds without consulting the final test set.
3. Freeze the evaluation protocol, configurations, and [quality criteria](requirements.md#47-ai-quality) before final testing. Compare configurations on matched cases and report resource use alongside quality.
4. Analyze false positives, missed defects, and unresolved claims by language and stage. Evaluate human effort separately through the review sessions described in RQ5.

### 11.2 Language scope and transfer

**Scope** — Approved. The initial study covers TypeScript and Python. Dataset coverage, label quality, and feasibility remain pending validation for each language.

| Evaluation | Task-specific training data | Held-out evaluation data |
| --- | --- | --- |
| Within-language | TypeScript only or Python only | The corresponding language |
| Transfer to Python | TypeScript only | Python |
| Transfer to TypeScript | Python only | TypeScript |
| Mixed-language | TypeScript and Python | TypeScript and Python, scored separately |

For each target language, compare the applicable runs on the same held-out cases. In the transfer runs, restrict task-specific training, calibration, and threshold selection to the source language. Record training set sizes so that differences in data volume are visible. Apply these training conditions only to trained components. Keep the untrained baselines as references on the same test cases.

Group related repositories, forks, and revisions of the same pull request before assigning training, development, and test splits. Keep each group in one split across both languages, including multilingual repositories. Check for duplicated changes across splits before evaluation. If too few independent cases remain, mark the affected comparison inconclusive and report the coverage gap.

[Microsoft's CodeBERT documentation](https://github.com/microsoft/CodeBERT#codebert) lists Python and JavaScript among six pretraining languages. TypeScript is absent from that list. Interpret cross-language results as transfer of task-specific training. Prior exposure to either language during pretraining cannot be ruled out.

### 11.3 Ground truth and annotation strategy

**Status** — Amended and approved on 2026-12-20. A human adjudicator assigns Gold reference labels using code, tests, and historical evidence where available. Training may also use audited Silver labels under the [annotation guidelines](dataset.md#6-annotation-guidelines). Model agreement supplies a provisional training target and cannot establish an independent defect or verify a reference label.

For Gold labels, record two judgments for each claim about a specific revision.

| Dimension | Question | Scope |
| --- | --- | --- |
| Defect validity | Did the claimed defect exist at the reviewed revision? | Assess the claim against all admissible evidence. Record whether it is supported, refuted, or unresolved. |
| Evidence sufficiency | Could a reviewer determine the answer from the exact input supplied to the verifier? | Assess each context condition separately. Record what establishes the answer or which facts are missing or conflicting. |

1. **Assess the visible evidence first.** Give the annotator the claim and the same evidence available to the verifier. Record the judgment and rationale before revealing information from later revisions. For the final test set, record the human assessment before showing any LLM suggestion or model prediction.
2. **Check the underlying defect.** Inspect the relevant code at the reviewed revision, test outcomes, and any subsequent fixes. Confirm that a test or fix addresses the specific claim. A later code change alone cannot establish that the original behavior was defective.
3. **Adjudicate and preserve provenance.** Record the evidence sources, rationale, and disagreements. If the underlying facts remain unresolved, flag the case for further review and report it separately from confirmed defects and refuted claims.
4. **Prevent leakage.** Keep later fixes, post-review test results, annotation notes, and reference labels out of verifier inputs. Keep all context variants of a claim in the same dataset split.

For the [classification strategies](#93-classification-strategies), assign Valid or Invalid only when the visible evidence establishes the corresponding adjudicated outcome. Assign Uncertain when the visible evidence is insufficient or conflicting. If the two assessments contradict each other, revisit the annotation before scoring. An unresolved underlying claim alone does not justify an Uncertain training label.

For training candidates, collect three independent model judgments on the same visible input. Only unanimous Valid or unanimous Invalid decisions qualify for Silver screening. Route disagreements, any Uncertain vote, and incomplete panels to human review. Randomly audit unanimous cases against human judgments. Set the sampling rate and acceptance criteria from pilot evidence before admitting Silver batches. Keep unaudited individual cases identified as Silver even when their batch passes.

For example, the full function may contain a guard that rules out a reported null dereference. The claim is refuted for that revision. A diff showing only the dereference may warrant Uncertain, while the same claim with the guard visible warrants Invalid. This distinction lets RQ4 vary context without changing the underlying defect label.

### 11.4 Data splitting and validation strategy

**Strategy** — Approved. Split by repository group, reserve a dedicated calibration set where feasible, and hold out a final test set under both the primary and fallback designs.

**Target proportions** — Proposed, pending dataset validation. The percentages refer to shares of examples. Keeping groups intact takes precedence over matching these targets exactly.

| Partition | Target | Permitted use |
| --- | ---: | --- |
| Training | 70% | Fit model parameters using Gold, eligible Silver, or both. |
| Validation | 10% | Use Gold labels to compare hyperparameters and select checkpoints. |
| Calibration | 10% | Use Gold labels to calibrate confidence and select abstention and escalation thresholds. |
| Final test | 10% | Evaluate frozen configurations on Gold labels assigned before annotators see model suggestions or predictions. |

**Partition checks**

1. Assign whole repository groups using the [language and transfer rules](#112-language-scope-and-transfer). Keep forks, related repositories, all revisions of a pull request, and all context variants of a claim together across both languages.
2. Check for exact and near-duplicate changes across partitions. Resolve overlapping cases by regrouping or excluding them before training. Document the decisions and repeat the overlap check.
3. Verify that model inputs obey the [annotation evidence boundary](#113-ground-truth-and-annotation-strategy). Exclude future fixes, later test results, reference labels, and adjudication notes.
4. Record the dataset version, group assignments, split procedure, and any random seed. Report actual counts by partition, independent repository group, language, class, and defect severity. Check whether enough independent examples support each planned comparison, especially critical defect recall.
5. For cross-language transfer, use only source-language examples for fitting, validation, and calibration. Keep the same held-out target cases across comparable runs.

**Fallback for limited data** — Reserve the final test groups first. If separate validation and calibration partitions are too sparse, use grouped cross-validation within the remaining development groups. For each held-out development fold, select and fit the model without that fold. Use the resulting out-of-fold predictions for calibration and threshold selection. Record the fold assignments and freeze all choices before final testing.

In grouped cross-validation, score and calibrate on Gold examples only. Exclude every record from the held-out repository groups, including Silver variants, from that fold's training data.

If the final test set lacks enough independent evidence for a required metric, report the affected comparison as inconclusive under the [AI quality criteria](requirements.md#47-ai-quality). Do not use final test outcomes to adjust thresholds or reassign groups.

### 11.5 Training and optimization strategy

**Strategy** — Approved. Start with manual experiments to identify influential hyperparameters. Use those results to narrow the automated search. Training and evaluation remain pending.

1. **Establish a baseline.** Follow the [model-specific comparisons](#102-model-candidates). Run a local feasibility pilot under the [training resource policy](#101-training-resources). Record peak memory, throughput, and any input truncation before comparing validation scores.
2. **Run controlled manual trials.** Start from a reproducible configuration and vary one factor at a time where feasible. Record training and validation curves, per-class errors, and resource use. Check whether apparent improvements persist across repeated runs before prioritizing a factor.
3. **Narrow the search.** Choose search ranges from the manual results. Consider learning rate, effective batch size, epochs, weight decay, dropout, and sequence length. For adapter training, also examine rank, scaling, and quantization where applicable. Record changes in visible evidence when sequence length varies.
4. **Run a bounded automated search.** Define the validation objective, quality safeguards, trial budget, and stopping rules before starting. Search selected factors jointly to capture interactions. Record failed and stopped trials alongside completed trials.
5. **Select and freeze.** Select checkpoints using validation results. Then calibrate confidence and set escalation thresholds under the [partition rules](#114-data-splitting-and-validation-strategy). Freeze each selected configuration before final testing. For grouped cross-validation, repeat model selection within each development fold's training portion.

Record the dataset and code revisions, model checkpoint, preprocessing, training parameters, seeds, hardware, runtime, and measured resource use for each trial under [FR-EVAL-005](requirements.md#fr-eval-005--preserve-reproducible-evaluation-records). Keep training and search costs separate from per-review inference cost.

**Open choices** — Search tooling, numerical ranges, validation objective, run counts, and compute limits remain TBD pending dataset inspection and feasibility measurements.

## 12. Evaluation Metrics

**Selection policy** — Approved. Apply absolute and baseline-relative quality requirements before comparing cost, latency, and resource use. Numerical thresholds and results remain pending.

### 12.1 Candidate classification and defect detection

Keep two units of analysis separate. Candidate classification measures decisions about supplied claims. End-to-end evaluation measures which independently labeled defects the full pipeline reports.

For each class, count true positives (TP), false positives (FP), and false negatives (FN) against the reference labels. Report the confusion matrix, class counts, and the following measures.

| Metric | Calculation |
| --- | --- |
| Precision | TP / (TP + FP) |
| Recall | TP / (TP + FN) |
| F1 | 2 × TP / (2 × TP + FP + FN) |
| Macro-F1 | Arithmetic mean of per-class F1 scores over the declared class set. |

Use the same Valid, Invalid, and Uncertain reference cases for both strategies. Map binary abstentions to Uncertain for the three-way comparison. Report separate results on determinate cases, including the number of abstentions. Follow the [annotation rules](#113-ground-truth-and-annotation-strategy) for cases without a reliable reference label.

For end-to-end precision, divide valid confirmed defect reports by all confirmed defect reports. For recall, divide distinct reference defects detected by all reference defects, including those missed during generation. Calculate critical recall on the critical subset. A defect reported only as uncertain remains undetected. Count a detected defect once for recall and report duplicates separately. Exclude advisories from defect metrics.

Report counts and denominators by language and configuration. Mark a metric unavailable if its denominator is zero. If any required class lacks a measurable F1, identify the missing class and withhold the full macro-average.

### 12.2 Confidence and abstention

- **Brier score** — On determinate cases, average the squared difference between predicted validity probability and the binary reference outcome (1 for Valid, 0 for Invalid). For three-class probabilities, report the mean sum of squared errors against one-hot labels separately. Compare scores only for identical targets and conventions.
- **Expected calibration error** — Group predictions into predefined confidence bins. Sum the absolute gap between accuracy and mean confidence in each nonempty bin, weighted by the fraction of evaluated predictions in that bin. Record bin boundaries and counts. Use the same prediction task when comparing calibration.
- **Coverage** — Divide candidates resolved as Valid or Invalid by all assessed candidates at that stage.
- **Selective risk** — Divide incorrect automated decisions by all automated decisions on labeled candidates at the same stage. A definitive answer on a reference Uncertain case is an error. Compare risk at matched coverage where feasible.

Use scores available before abstention for calibration. Report unavailable probability outputs explicitly. See [Guo et al. on calibration](https://proceedings.mlr.press/v70/guo17a.html) and [Geifman and El-Yaniv on selective classification](https://proceedings.neurips.cc/paper/2017/hash/4a8423d5e91fda00bb7e46540e2b0cf1-Abstract.html).

### 12.3 Cascade efficiency and operational cost

| Metric | Calculation or reporting rule |
| --- | --- |
| Escalation rate | Candidates sent to the second verifier divided by all candidates entering P2. |
| Escalation resolution rate | Escalated candidates resolved as Valid or Invalid divided by all escalated candidates. Report correctness separately. |
| Unresolved rate | Candidates still awaiting human verification divided by all candidates entering the pipeline. Report failed assessments separately. |
| Large-model calls saved | B2 verification calls minus P2 large-model verification calls on matched cases. Include retries and report the actual counts, since a call may process multiple candidates. |
| Cost and tokens | Report total inference cost and token use per pull request and cost per confirmed valid finding. Include retrieval-related inference, retries, and escalation. Document prices and local compute assumptions. |
| Latency and capacity | Report median and P95 verification and end-to-end latency, peak GPU memory, and throughput with units, workload, and hardware. |

### 12.4 Human verification effort

For RQ5, report median active person-minutes per pull request under the [product measurement rules](product.md#10-success-metrics). Include time investigating unresolved findings. Report correct decisions divided by adjudicated decisions and count missed reference defects for each workflow. Compare matched tasks and record critical misses separately.

### 12.5 Model selection under quality constraints

1. Use development data to define thresholds, minimum evidence, comparison rules, and tie-breaking criteria before final testing. Keep calibration and held-out evaluation separate under [Section 11.4](#114-data-splitting-and-validation-strategy).
2. Compare B2 with B1 to assess verification. Use B2 as the primary reference for subsequent candidates. Apply the [quality gates](requirements.md#47-ai-quality) to precision, recall, and critical defect recall. Unmet safeguards produce a failed decision. Insufficient evidence produces an inconclusive decision.
3. Compare only passing configurations for integration. Report quality, cost, latency, and resource use side by side. Retain the Pareto frontier, where no other eligible configuration is at least as good on every selected objective and strictly better on one.
4. If none qualify, report that outcome. If several remain, document their trade-offs. A benchmark result alone does not authorize deployment.

## 13. Experimental Design

**Strategy** — Approved. Use progressive elimination to concentrate advanced experiments on viable candidates while preserving the comparisons needed to answer each research question.

### 13.1 Experiment groups

**Status** — Planned for all ten groups. Each ID identifies a group of related runs. Individual run configurations, resource use, errors, and results belong in the experiment registry under [FR-EVAL-005](requirements.md#fr-eval-005--preserve-reproducible-evaluation-records).

| ID | Experiment | Comparison or control | Research questions |
| --- | --- | --- | --- |
| EXP-001 | Unfiltered LLM review | Establish B1 and retain the original candidates for matched comparisons. | RQ1 |
| EXP-002 | LLM verification | Compare B2 with B1 on the same candidates to test H1. | RQ1 |
| EXP-003 | CodeBERT classification | Compare a frozen encoder with a trained head against full fine-tuning. Keep this supervised baseline separate from B3. | RQ2 |
| EXP-004 | Zero-shot lightweight verification | Compare each Qwen B3 run with B2 and preserve the checkpoint and inputs for EXP-005. | RQ2 |
| EXP-005 | Fine-tuned lightweight verification | Compare P1 with its matched B3 control and with B2 for H2. | RQ2 |
| EXP-006 | Binary vs. three-class verification | Compare abstention with direct uncertainty prediction on the same labeled cases at comparable coverage. | RQ2, RQ3 |
| EXP-007 | Cascaded verification | Compare P2 with B2 for H3a and with the same lightweight checkpoint in P1 for H3b. | RQ3 |
| EXP-008 | Context ablation | Hold claims and verifier fixed while varying the evidence supplied. Measure accuracy gains per additional input token for H4. | RQ4 |
| EXP-009 | Cross-language generalization | Compare within-language, transfer, and mixed-language runs on matched target cases. Report context effects by language where supported. | RQ2, RQ4 |
| EXP-010 | Human verification study | Compare the existing workflow with a qualifying Slopslap configuration on comparable tasks for H5. | RQ5 |

**Training label comparison within EXP-005.** Compare Gold only, Silver only, and Gold plus Silver using the same starting checkpoint, input policy, and held-out Gold cases. Use the binary task for the matched comparison because Silver has no Uncertain targets. Preserve the separate three-class study in EXP-006. Record class counts, repository coverage, unique examples, and training budget per run. Report differences in sample size and case difficulty so gains from additional data are distinguishable from effects of label quality. Freeze all three configurations before the shared final evaluation.

### 13.2 Execution and selection

1. **Screen feasibility.** Give every candidate in [Section 10.2](#102-model-candidates) an initial assessment. Use the hardware pilot to estimate memory, throughput, and cost. Document evidence lost to truncation. Set the compute budget and selection criteria before comparing development scores.
2. **Establish controls.** Run EXP-001 and EXP-002 on development data. Use EXP-003 and EXP-004 to establish the appropriate control for each model family. Preserve input revisions and candidate IDs across runs.
3. **Select candidates.** Use the [training and calibration procedure](#115-training-and-optimization-strategy) for EXP-005 and EXP-006. Record the evidence, resource limits, and reason for each exclusion. If independent Uncertain labels are insufficient, leave the three-class comparison pending.
4. **Run targeted comparisons.** Advance viable configurations to EXP-007 through EXP-009. Retain B1, B2, and the matched controls required by [Section 8.2](#82-planned-comparisons), even when a control is unsuitable for deployment. If a required comparison becomes infeasible, identify the affected research question and report the gap.
5. **Evaluate frozen configurations.** Freeze the selected checkpoints, prompts, thresholds, matching rules, and analysis plan before accessing the final test set. Apply the [quality gates](#125-model-selection-under-quality-constraints) to the held-out comparisons. Do not use final results to resume tuning or select a different candidate for retesting on those cases.
6. **Assess human effort.** Proceed to EXP-010 only when an eligible configuration passes the quality gates. If none qualifies, leave RQ5 unanswered. Automated latency measurements cannot establish human time savings.

**Pending decisions** — Trial counts, random seeds, compute limits, statistical tests, and the human study sample size depend on pilot measurements and dataset coverage. Record them before the corresponding final evaluations.

## 14. Expected Contributions

**Status** — Planned. The [pilot runs](experiments.md#63-first-pilot-runs) are provisional and support no conclusion yet.

| Area | Expected contribution |
| --- | --- |
| Empirical evidence | Quantify how verification, fine-tuning, context, and escalation affect defect detection and resource use. Report results separately for TypeScript and Python, including configurations that fail the quality criteria. |
| Evaluation methods | Provide annotation guidance that separates defect validity from evidence sufficiency, a procedure for evaluating abstention, and a reproducible record of each comparison. |
| Engineering | Develop a benchmark CLI, training and calibration workflows, and interchangeable verification approaches for the experiments in Section 13. |
| Product decisions | Assess whether a candidate justifies integration and whether reviewers spend less active time without missing more defects. Report inconclusive outcomes when evidence is insufficient. |

### 14.1 Selective publication

**Policy** — Approved. The following plan describes intended availability. Each release requires separate approval from the project owner and a review of applicable licenses, data rights, and privacy constraints.

| Artifact | Release plan |
| --- | --- |
| Research documentation and evaluation methodology | Prepare for public release. |
| Benchmark results | Prepare verified results for publication with the protocol, limitations, and reproducibility details. Exclude private repository content. |
| Evaluation CLI | Plan an open-source release. The license remains TBD. |
| Training code and fine-tuned model weights | Decide separately after reviewing the relevant rights and dependencies. |
| Commercial application source code | Keep private. |

Dataset redistribution requires its own decision. Publishing a benchmark report does not authorize release of the underlying examples.

## 15. Limitations

- **Scope of inference.** The initial study covers defect claims in TypeScript and Python. It cannot establish performance for other languages, the quality of Code Slop advisories, or the effectiveness of the proposed Risk Classifier.
- **Candidate coverage.** A verifier can assess only claims the generator produced. The end-to-end evaluation can measure missed defects only where independent reference labels exist.
- **Model comparisons.** The three checkpoints differ in architecture, pretraining, context capacity, and adaptation method. A cross-model performance difference cannot identify which factor caused it.
- **Resources and availability.** Local memory limits may restrict sequence length or trial counts. Provider availability and pricing can change. Results apply to the recorded configurations and conditions.
- **Human effort.** The benchmark cannot establish developer time savings. Evidence for RQ5 depends on recruiting participants and observing comparable review tasks.
- **Independent reproduction.** A public evaluation protocol or CLI may support partial replication. Reproducing a specific run also depends on access to its dataset, checkpoints, and model versions. Section 14.1 leaves some release decisions open.

## 16. Threats to Validity

The following risks affect how the planned comparisons can be interpreted. The controls describe work to perform during evaluation.

| Threat | Potential bias | Control |
| --- | --- | --- |
| Annotation hindsight | Seeing a later fix can make a claim appear obvious from an incomplete diff. | Record the visible-evidence judgment before revealing later information. Preserve disagreements under Section 11.3. |
| Correlated model errors | All three models may agree on the same mistake. Unanimous cases may also be easier than cases referred to humans. | Randomly audit unanimous cases, retain the original votes, and report audit errors and case mix alongside the Gold-only baseline. |
| Leakage across repositories | Forks, near-duplicates, or related revisions can inflate transfer scores. | Audit groups and overlaps under Section 11.4. Disclose uncertainty about exposure during model pretraining. |
| Unequal evidence | A longer context window or extra retrieval can account for a gain attributed to the verifier. | Match starting evidence, record truncation and additional retrieval, and use EXP-008 to isolate context effects. |
| Selective abstention | A system can appear accurate by deferring difficult cases to humans. | Report coverage, selective risk, unresolved counts, and end-to-end recall together. Include the time spent on unresolved claims in EXP-010. |
| Sparse or correlated observations | Several claims from one repository may dominate results. Rare critical defects may yield unstable estimates. | Report independent group counts and critical cases. Account for grouping in the uncertainty analysis and withhold conclusions when evidence is insufficient. |
| Repeated model selection | Repeated tuning on evaluation cases can inflate the apparent benefit of a candidate. | Freeze rules and configurations before final testing and record excluded candidates and failed runs. |
| Human study order effects | Familiarity with a change may shorten a second review. | Use comparable tasks, record prior familiarity, and account for task order when interpreting differences. |
| Provider variation | Routing, prices, or model revisions can change between runs. | Record versions, provider, time, and cost basis. Flag comparisons affected by unobserved or incompatible changes. |

## 17. References

### Code review and verification

- Alibaba. [OpenCodeReview, review filter implementation](https://github.com/alibaba/open-code-review/blob/fcfc49ce916aaae2c85f9a775db40e652c2aff16/internal/agent/agent.go#L1898-L2042), commit fcfc49c.
- Tantithamthavorn et al. [RovoDev Code Reviewer: A Large-Scale Online Evaluation of LLM-based Code Review Automation at Atlassian](https://arxiv.org/abs/2601.01129).
- Pan et al. [CRJudgeBench: Can AI Detect Plausible but Invalid Code Reviews?](https://arxiv.org/abs/2609.37216).
- Song et al. [CIVER: Causal Intervention Verification for Reliable Code Review](https://arxiv.org/abs/2610.36010).

### Cascades, calibration, and abstention

- Chen, Zaharia, and Zou. [FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance](https://arxiv.org/abs/2305.05176).
- Guo et al. [On Calibration of Modern Neural Networks](https://proceedings.mlr.press/v70/guo17a.html). ICML, 2017.
- Geifman and El-Yaniv. [Selective Classification for Deep Neural Networks](https://proceedings.neurips.cc/paper/2017/hash/4a8423d5e91fda00bb7e46540e2b0cf1-Abstract.html). NeurIPS, 2017.

### Model documentation

- Microsoft. [CodeBERT pretraining and model documentation](https://github.com/microsoft/CodeBERT#codebert).
- [Section 10.2](#102-model-candidates) links to the inspected CodeBERT, Qwen3, and Qwen2.5-Coder revisions, configuration files, and license sources.
