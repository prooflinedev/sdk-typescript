---
id: fail-on-parity
title: Fail a CI job on open findings, with the CLI's --fail-on semantics
status: ready
owner: pm
description: A failOn option on waitForReview and an exported pure evaluateFailOn(outcome, severity) that measure a review against a WARNING or SERIOUS threshold as the Proofline CLI's --fail-on does, with the CLI's exit codes.
---

# Fail a CI job on open findings, with the CLI's `--fail-on` semantics

## Goal

A CI script that uses `@proofline/sdk` can fail its job when a completed review has a finding at or above `WARNING` or `SERIOUS` that `--fail-on` counts, with the CLI's verdicts and exit codes (0, 2, 3, 4) **for every outcome `waitForReview` returns**. Which CLI command each case follows:

| Case | Follows | Exit |
|---|---|---|
| Completed pull-request review | `ci_verdict` (used by `proofline ci review` and by `proofline review --pr`) | 0 or 3; 4 without `open_items`; 4 for malformed counts or a null review (SDK addition, D8) |
| Completed review of any other kind | `review_verdict` → `findings_reach` (`proofline review`) | 0 or 3; 4 for unreadable environment findings or a null review (SDK addition, D8, D17) |
| `INCOMPLETE`, `FAILED`, `STOPPED` | both commands | 2 |
| Whole-repository review (`audit_mode` set) | `show` (`proofline review`) | 2 |
| `TIMED_OUT`, no read answered (`review: null`) | both commands | 4 |
| `TIMED_OUT` after a read (`review` not null), every kind | `show` (`proofline review`; `ci review` would give 4) — D14 | 2 |

Out of scope: a `ProoflineError` thrown by `waitForReview` is not mapped by the SDK (D15). The README example catches it and exits 4.

Today `waitForReview` returns a `ReviewOutcome` (`status`, `reviewUrl`, `review`, `gaps`, `reason`) and the caller has to work out for themselves which findings are open, which reach the threshold, and that completeness is checked first.

## Evidence

### Proofline docs (re-fetched 2026-12-16; quotes matched verbatim by the spec-auditor)

https://proofline.sh/docs/ci/ ("Exit codes" and `--fail-on`):
- Exit 0: "The review completed, with no open finding at or above `--fail-on` when that flag is set".
- Exit 2: "The review ended without a complete result; the output names each gap".
- Exit 3: "The review completed with an open finding at or above `--fail-on`".
- Exit 4 includes: "no finished review existed by the deadline; or `--fail-on` had no open-finding counts to read".
- "Without `--fail-on`, a completed review exits 0 even when it has findings, because pull-request reviews are advisory."
- "Exit 0 reports that the review completed and that no open finding reached the job's threshold." "It does not establish that the change has no risk."
- "It counts the review's open findings in both the environment and code-only assessments," "including those of a partial code-only assessment beside complete environments."
- "A finding that someone dismissed, accepted as a risk or marked fixed does not count toward it;" "a finding whose dismissal or acceptance has expired counts again."
- "Exits 2 and 4 are never a pass." "A review that did not finish exits 2 or 4 whatever it found, because its findings are not its whole result."
- "When the review was still running when the command last read it, the object's outcome is null and the command exits 4, where proofline review exits 2."
- "When Proofline cannot be reached or fails, standard output is empty and the command exits 4, where proofline review exits 1."

https://proofline.sh/docs/cli/ (`--fail-on`):
- "To fail a script on findings, add `--fail-on` with `warning` or `serious`".
- "A pull request's review, with `--pr`, counts the findings the server reports as still open on it, in both the environment and code-only assessments, so a finding someone dismissed, accepted as a risk or marked fixed does not count."
- "Reviews of local changes, commits, ranges and named files count unresolved findings, including those a partial code-only assessment recorded."
- "With `--fail-on`, a completed review exits 3 when `open_items` counts an open finding at or above the threshold, including one of a partial code-only assessment, 0 when it counts none, and 4 when the server returns it without `open_items`, because the threshold could not be measured."
- "A record of other commits counts nothing, even when `review.code_assessment` lists findings."
- "An incomplete or unavailable result keeps its own nonzero exit, whatever it found."
- "A command that shows a review exits 0 only for a complete result, 2 for any other result it could read, 4 when no read of the review answered before `--timeout`".

https://proofline.sh/help/merge-gate/ (the merge gate, a different, server-side policy; context only):
- "Fails when the review lists a supported finding at the chosen severity or above, from an environment check that finished or from the code review."
- "Fails at either blocking severity when an earlier finding on the pull request is still open at that severity."

https://proofline.sh/docs/sdks/:
- "An `ALLOW` decision means the captured policy allowed that head, not that deploying it carries no risk."
- "A `RESOLVED` finding, or one that no longer appears, says only that the reviewer no longer reports it,"
- "`COMPLETED` and an empty list of findings say the review ran and recorded no finding."

None of these pages documents how much a review's findings vary from one run to the next.

### CLI source (https://github.com/prooflinedev/cli, public, Apache-2.0, pinned at `be3604a1e7ae2f23758064ccee974476d236e9d5`, `main` on 2026-12-16)

The strongest evidence for "same semantics". Every claim below was checked by the spec-auditor at that SHA.
- `src/lib.rs`, `ci_verdict`: "Completeness decides first: only a complete review is measured against `fail_on`,". Arms: `None => Verdict::Unavailable`; `Some(Outcome::Incomplete | Outcome::Failed | Outcome::Stopped) => Verdict::NotComplete`; for `Completed`: `(Some(_), None) => Verdict::Unavailable` (no counts), else `Severity::Warning => open.open_findings`, `Severity::Serious => open.serious_findings`, and `count > 0` gives `Verdict::ThresholdReached`. Doc: "The server's `open_items` counts alone measure it" ... "so a finding someone dismissed, accepted as a risk or marked fixed does not count." "Without the counts the threshold cannot be measured, which is never a pass."
- `src/lib.rs`, `review_verdict`: `if detail.kind == "PULL_REQUEST"` (exact, case-sensitive) it calls `ci_verdict`; otherwise `outcome::findings_reach(detail, threshold)`. Doc: "other reviews have no finding decisions, so their unresolved findings count, as in a Git hook."
- `src/lib.rs`, `show()`: checks `raw.get("audit_mode").is_some_and(|mode| !mode.is_null())` before completeness; an audit is printed by `print_audit` and returns `Verdict::NotComplete`. A last read whose state is still running returns `Verdict::NotComplete` (exit 2); only "no read answered" gives `Verdict::Unavailable` (exit 4).
- `src/main.rs`: `Verdict::Done` → 0, `NotComplete` → 2, `ThresholdReached` → 3, `Unavailable` → 4. A thrown error (`report_error`) exits 1.
- `src/model.rs`: `OpenItems { open_findings: u64, serious_findings: u64, .. }`, so malformed counts fail decode and exit 1. `Assessment.findings: Vec<Finding>` (no default), so a malformed environment finding fails decode. `CodeAssessmentRead` is `#[serde(untagged)] Recorded(CodeAssessment) | Unavailable(serde_json::Value)`, so a code record that fails typed decode is ignored, not an error.
- `src/outcome.rs`, `findings_reach`: any finding in `review.assessments[].findings` (every assessment, whatever its status) or in `code_assessment(review)` with `!resolved(finding) && threshold.reached_by(&finding.severity)`; `resolved` is `finding.lifecycle_state == "RESOLVED"`. `code_assessment` takes `CodeAssessmentRead::recorded`, which also requires non-empty `head_commit_sha` and `base_commit_sha` and a `status` of `PENDING`, `RUNNING`, `COMPLETED`, `INCOMPLETE` or `EXCLUDED`; it then returns none when the record's head or base differs from the review's (case-insensitive; skipped when the review's value is absent), or when any finding's `risk_domain` is `"[withheld: environment value]"`. The record's own status does not matter beyond decoding, so a partial (`INCOMPLETE`) code record counts.
- `src/severity.rs`: `parse` maps `"NOTE" | "WARNING"` to `Warning` and `"SERIOUS" | "CRITICAL"` to `Serious`, anything else to `None`; `reached_by` is `Self::parse(severity).is_none_or(|known| known >= self)`, so an unknown severity string (including `""`) reaches every threshold. Case-sensitive. `parse_threshold` accepts exactly `"WARNING"` and `"SERIOUS"`.

### Contract (`openapi.public.json`)

- `CustomerReviewDetail.open_items` (`OpenItemsView`, nullable, not required): "What Proofline still has open for the reviewed head, counted from the current finding decisions. Absent while the review is `PENDING` or `RUNNING`, and for a whole-repository review".
- `OpenItemsView.open_findings`: "Unresolved recorded finding series, including notification-suppressed findings, decisions whose dismissal or risk acceptance expired, and earlier published series of the pull request that this review did not find again, and the supported findings its `KIAN` environment assessments published ... which have no severity." `OpenItemsView.serious_findings`: "The `SERIOUS` findings among `open_findings`." Also `earlier_findings: EarlierOpenFinding[]` and `accepted_risks`.
- `CustomerFinding.severity`: "`SERIOUS` or `WARNING`." (the shared fixture `tests/fixtures/finding-vocabulary.json` also lists `NOTE` and `CRITICAL`). `CustomerFinding.lifecycle_state`: "`NEW`, `UNCHANGED`, `RESOLVED` or `REINTRODUCED`." `CustomerFinding.validation` / `latest_validation` (`CustomerFindingValidation.validation`: "`CONFIRMED`, `DISMISSED`, `FIXED`, `ACCEPTED_RISK` or `ALREADY_COVERED`").
- `CustomerFindingValidation` has **no expiry field** (only `FindingValidationsExportRow.expires_at` has one). So "dismissed, accepted as a risk or marked fixed, unless expired" cannot be computed from the review read; only the server's `open_items` counts encode it. Earlier open findings are likewise reachable only as counts and `EarlierOpenFinding` rows in `open_items`, never as `CustomerFinding`s of this review.
- `CustomerReviewDetail.kind`: "`PULL_REQUEST`, `DEPLOYMENT`, `PATCH`, ..., `COMMIT`, `FILES`, `MERGE_GROUP`, or `REVISION_SCAN`". `audit_mode`: set "when this whole-repository review writes a report. Its findings are in that report"; "Null for every other review."
- `CustomerReviewDetail.open_items_observation.open_findings` (`OpenFindingCounts.serious` / `.warning`) also counts open series, but the CLI does not read it.

### SDK code (`main` = a8f083a)

- `ProoflineClient.waitForReview` (`src/index.ts`) returns `ReviewOutcome`; `terminal` maps the review to `COMPLETED | INCOMPLETE | FAILED | STOPPED` and matches the CLI's `outcome::terminal`; the wait itself sets `TIMED_OUT`, with `review` `null` when no read answered and the last read otherwise. `ReviewOutcome.review` already carries `kind`, `audit_mode`, `open_items`, `assessments[].findings` and `code_assessment`, so no extra request is needed.
- The private `codeAssessment` does the id, SHA, status and findings-array checks but returns `null` whenever the review has environment assessments, so it cannot be reused as-is for the CLI's code-lane rule.
- Tests: `tests/http.test.mjs` (helpers `server(t, handler)`, `json`, `review`, `assessment`, `codeAssessment`); `package.json` runs `node --test tests/*.test.mjs`, so a new `tests/fail-on.test.mjs` is picked up. `check-claims.mjs` checks only property, method and function names, not type aliases or string values.

## Non-goals

- Changing `waitForReview`'s polling, timeout or `status` mapping, or any `ReviewOutcome` field other than the new optional `failOn`.
- A ratchet on `lifecycle_state` (`NEW` versus `UNCHANGED`): rejected by the human.
- Reading the merge gate (`merge_gate.decision`) or `open_items_observation`. The merge gate is a separate server policy; the CLI's `--fail-on` reads neither.
- SARIF or JSON output, or listing the findings that reached the threshold.
- Any edit to `src/schema.d.ts` or `src/operations.ts`.

## Tasks

| id | title | size | depends_on | touches |
|---|---|---|---|---|
| T-001 | `evaluateFailOn`: completeness first, then pull-request `open_items` counts | M | none | `src/fail-on.ts` (new), `src/index.ts`, `tests/fail-on.test.mjs` (new) |
| T-002 | `evaluateFailOn` for reviews that are not pull requests: unresolved findings | S | T-001 | `src/fail-on.ts`, `tests/fail-on.test.mjs` |
| T-003 | `waitForReview` accepts `failOn`, proved against the mock server | S | T-001, T-002 | `src/index.ts`, `tests/http.test.mjs` |
| T-004 | Document fail-on and run it from the packed package | S | T-003 | `README.md` |

Strictly sequential: T-002 extends the function and test file T-001 creates; T-003 touches `src/index.ts` after T-001 and calls the finished function; T-004 documents and end-to-end tests the finished surface.

## API (decided)

```typescript
export type FailOnSeverity = "WARNING" | "SERIOUS";
export type FailOnVerdict = "THRESHOLD_NOT_REACHED" | "THRESHOLD_REACHED" | "NOT_COMPLETE" | "UNMEASURED";
export interface FailOnResult {
  severity: FailOnSeverity;   // the threshold measured
  verdict: FailOnVerdict;
  exitCode: 0 | 2 | 3 | 4;    // THRESHOLD_NOT_REACHED 0, NOT_COMPLETE 2, THRESHOLD_REACHED 3, UNMEASURED 4 (the CLI's codes)
  reason: string;             // one of the fixed texts in T-001
}
export function evaluateFailOn(outcome: ReviewOutcome, severity: FailOnSeverity): FailOnResult;

export interface WaitOptions { timeoutMs?: number; failOn?: FailOnSeverity }
export interface ReviewOutcome { /* existing fields */ failOn?: FailOnResult }
// overload: with failOn given, the result's failOn is not optional
waitForReview(orgId: string, reviewId: string, options: WaitOptions & { failOn: FailOnSeverity }): Promise<ReviewOutcome & { failOn: FailOnResult }>;
waitForReview(orgId: string, reviewId: string, options?: WaitOptions): Promise<ReviewOutcome>;
```

Order of evaluation in `evaluateFailOn` (parity with `show`, `ci_verdict` and `review_verdict`):
1. `severity` not exactly `"WARNING"` or `"SERIOUS"` → throw `TypeError("failOn must be WARNING or SERIOUS")`.
2. `outcome` not a non-null object, or `outcome.status` not a string → throw `TypeError("outcome must be a ReviewOutcome")`.
3. `outcome.review` is a non-null object and `review.audit_mode` is present and not `null` (any value, including `""`) → `NOT_COMPLETE` / 2 (`show` checks audits before completeness).
4. `outcome.status === "TIMED_OUT"`: `review` null → `UNMEASURED` / 4; `review` not null → `NOT_COMPLETE` / 2, for every kind (D14).
5. `outcome.status !== "COMPLETED"` → `NOT_COMPLETE` / 2.
6. `outcome.review` not a non-null object → `UNMEASURED` / 4.
7. `review.kind === "PULL_REQUEST"` (exact) → only the selected count is read: `open_items.open_findings` (WARNING) or `open_items.serious_findings` (SERIOUS); missing or not a non-negative safe integer → `UNMEASURED` / 4; `> 0` → `THRESHOLD_REACHED` / 3; `0` → `THRESHOLD_NOT_REACHED` / 0.
8. Any other `kind` → the CLI's `findings_reach` rule (T-002).

`waitForReview` with `failOn` validates it as step 1 before sending any request, and sets `outcome.failOn = evaluateFailOn(outcome, failOn)` on every outcome it returns. Without `failOn`, outcomes have no own `failOn` property.

## Decisions

| id | Decision | Alternatives rejected |
|---|---|---|
| D1 | Parity target is the CLI source at `be3604a1e7ae2f23758064ccee974476d236e9d5` (`show`, `ci_verdict`, `review_verdict`, `findings_reach`, `code_assessment`, `Severity::reached_by`), not a reading of the docs alone | Re-deriving "open" from the docs (rejected: the docs do not say how pull-request and other reviews differ, or how unknown severities rank; the source does) |
| D2 (human, Q1) | Both surfaces: `WaitOptions.failOn` and an exported pure `evaluateFailOn(outcome, severity)`; the option calls the function. `ReviewOutcome.failOn` is optional and present only when requested, with an overload that makes it non-optional when `failOn` is passed | Option only, or function only (rejected by the human). `failOn: FailOnResult \| null` always present (rejected: it adds a key to every existing outcome and breaks TypeScript code that builds `ReviewOutcome` values) |
| D3 (human, Q2) | The result includes `exitCode` (0, 2, 3, 4) next to `verdict` and `reason` | No `exitCode`; a `fails: boolean` (rejected by the human) |
| D4 (human, Q3) | Unfinished outcomes never measure the threshold: `INCOMPLETE`, `FAILED`, `STOPPED` → `NOT_COMPLETE` / 2; `TIMED_OUT` with `review: null` → `UNMEASURED` / 4; `TIMED_OUT` after a read → D14 | Reporting `THRESHOLD_REACHED` from a partial result (rejected: "A review that did not finish exits 2 or 4 whatever it found") |
| D5 (human, Q4) | Pull-request reviews are measured by the server's `open_items` counts alone (`open_findings` for WARNING, `serious_findings` for SERIOUS), so earlier open findings of the pull request count and dismissals that expired count again | Filtering this review's `CustomerFinding`s by `validation` (rejected: `CustomerFindingValidation` has no expiry, and earlier open findings are not in this review's findings). Reading `open_items_observation.open_findings` (rejected: the CLI does not) |
| D6 (human, Q5) | Other kinds follow `findings_reach`: count every environment finding and every finding of a decodable code record of the reviewed commits whose `lifecycle_state` is not `RESOLVED`, ignore `validation` and `open_items`, and let unknown severity strings reach every threshold. The README states the limitation that such reviews have no finding decisions and are measured by their own findings alone, so a borderline finding reported by one run and not the next can change the result | Counting `RESOLVED` findings; `UNMEASURED` for every non-PR kind (rejected by the human) |
| D7 (F7) | No reason text or README sentence calls an excluded finding "not open". `THRESHOLD_NOT_REACHED` reads "no finding that fail-on counts reached the fail-on severity" | "no open finding reached ..." (rejected: a `RESOLVED`, withheld-code or other-commit finding is excluded, not shown to be closed; SDK rule on `RESOLVED`) |
| D8 | Missing `open_items` → `UNMEASURED` / 4 (CLI parity). Malformed counts, malformed environment findings, and a non-object review on a COMPLETED outcome → `UNMEASURED` / 4: an **SDK addition**; the CLI fails decode and exits 1 | Throwing `urn:proofline:sdk:invalid-response` (rejected: the function is pure and sends no request, and 4 keeps it a failing exit) |
| D9 | The threshold is spelled `"WARNING"` / `"SERIOUS"` exactly, case-sensitive, as the CLI's `parse_threshold` | Accepting lowercase `warning` / `serious` as the CLI flag does on the command line (rejected: the SDK uses the contract's spelling) |
| D10 | A review with `audit_mode` present and not null is `NOT_COMPLETE` / 2, before completeness is checked | Measuring it by its assessment findings (rejected: its "findings are in that report", and `show` returns `NotComplete`) |
| D11 | A non-object `outcome` throws `TypeError("outcome must be a ReviewOutcome")` | `UNMEASURED` (rejected: it is a programming error, like a bad severity, not a review state) |
| D12 | New names avoid `safe`, `passed`, `clean`; `THRESHOLD_NOT_REACHED` and exit 0 are never described as safe or as no risk. The README may repeat the docs' negated disclaimer "It does not establish that the change has no risk." | Banning the phrase "no risk" even in negation (rejected by the lead in F17) |
| D13 | The README section goes directly after `## Errors and refusals`, before `## Coverage uploads` | Elsewhere (no reason to separate it from error handling) |
| D14 (human, Q-F4) | `TIMED_OUT` after a read (`review` not null) → `NOT_COMPLETE` / 2 for every kind (`proofline review` parity: `show` returns `NotComplete` for a last read still running; /docs/cli/ "2 for any other result it could read"). `TIMED_OUT` with `review: null` → `UNMEASURED` / 4 | 4 for every kind (`ci review` parity); 4 for `PULL_REQUEST` and 2 otherwise (both rejected by the human) |
| D15 (human, Q-F8) | The Goal covers only outcomes `waitForReview` returns; the SDK does not map a thrown `ProoflineError`. The README says so, and its example catches `ProoflineError` and sets `process.exitCode = 4` | The example mapping status to 4 or 1 as the CLI does (rejected by the human). No catch at all, leaving Node's exit 1 (rejected by the human) |
| D16 (human, Q-F16) | Verdict names `THRESHOLD_REACHED`, `THRESHOLD_NOT_REACHED`, `NOT_COMPLETE`, `UNMEASURED` | `REACHED` / `NOT_REACHED` (rejected: the name does not say what was reached; the CLI's variant is `ThresholdReached`) |
| D17 (R2-5) | When any assessment's environment findings cannot be read (T-002 rule), the result is `UNMEASURED` / 4 even if another assessment or the code record holds a finding that reaches the threshold. Consistent with D8: the threshold is never measured on partly unreadable data | `THRESHOLD_REACHED` when a readable finding reaches (rejected: it would measure a review the SDK could not fully read; both are failing exits) |
| D18 (R2-4, Q-A1) | Known SDK divergence: the SDK decodes only `severity` and `lifecycle_state` on environment findings, and `id`, the SHAs, `status`, `findings` and each finding's `severity`, `lifecycle_state` and `risk_domain` on the code record. The CLI's `Finding` at `be3604a1e7ae2f23758064ccee974476d236e9d5` also requires `id` (UUID), `claim`, `impact` and `evidence_refs` (objects with string `kind` and `label`), and its `CodeAssessment` requires a UUID `id` and string-array-or-null `reason_codes`. On a body that violates those, the CLI ignores the code record or exits 1 where the SDK measures. The contract makes those fields required on `CustomerFinding`, so a conforming server never triggers it | Replicating the CLI's full typed decode (rejected: it duplicates the contract types for bodies a conforming server never sends) |

## Open questions

None. Q-A1 (the CLI's required `Finding` fields) was answered by the spec-auditor in round 2 and is recorded as D18.

## Questions answered by the human (2026-12-16)

- **Q-F4 → D14.** `TIMED_OUT` after a read gives exit 2 for every kind. Applied in T-001/AC5 and T-003/AC8.
- **Q-F8 → D15.** Option (i), with the README example catching `ProoflineError` and exiting 4. Applied in T-003 (Objective, Non-goals) and T-004 (code block, AC1, AC2 item 11, AC7).
- **Q-F16 → D16.** Option (b), `THRESHOLD_REACHED` / `THRESHOLD_NOT_REACHED`. Applied in every AC, test name, reason key and README sentence in T-001 to T-004.

## Audit round 1 resolutions

| Finding | Resolution | Where |
|---|---|---|
| F1 | E2E step 2 adds `npm pkg set type=module`; AC states the module type. Same fix in the template | T-004 AC5 and E2E step 2; `projects/template/T-002-document-and-e2e.md` AC2 and step 2 |
| F2 | Separate `import { evaluateFailOn }` statement; "green" as defined in projects/README.md | T-003 AC9 (integration tests moved from old T-003) |
| F3 | `git diff --exit-code -- src/schema.d.ts src/operations.ts` | T-001 AC12, T-003 AC10 |
| F4 | Goal table names the CLI command per case; timeout after a read → 2 for every kind (D14); `review: null` → 4 | README Goal, Order of evaluation step 4, D4, Q-F4; T-001 AC5; T-003 AC7, AC8 |
| F5 | Decodable-record rule (id, non-empty SHAs, known status, typed findings), malformed record ignored; rows added; Note corrected | T-002 rule, AC5 rows 6, 7, 9, 10, Notes; README Evidence |
| F6 | Partial code record row; `status` stated in every row; integration test on the shared fixture | T-002 AC5 row 2; T-003 AC6 |
| F7 | THRESHOLD_NOT_REACHED reason and README sentence say "no finding that fail-on counts"; ban on "no open finding" | D7; T-001 reason table; T-004 AC2 item 5, AC4 |
| F8 | Goal narrowed to returned outcomes; README example catches `ProoflineError` and exits 4 (D15) | README Goal, D15; T-004 code block, AC1, AC2 item 11, AC7 |
| F9 | Non-mutation test loops over every AC4 to AC10 input (and T-002's inputs) | T-001 AC11; T-002 Tests |
| F10 | Exact lines and sentences, each verified by `grep -cF` / `grep -cxF` | T-004 AC1, AC2 |
| F11 | 14-call list; only the selected field is read, with two rows proving it | T-001 AC10 |
| F12 | `audit_mode` set when present and not null; `kind: "REVISION_SCAN"`; `""` row; audit before completeness | D10; Order step 3; T-001 AC7, Notes |
| F13 | Malformed counts labelled an SDK addition | D8; T-001 Notes |
| F14 | /docs/cli/ quotes given in full | README Evidence |
| F15 | CLI SHA `be3604a1e7ae2f23758064ccee974476d236e9d5` recorded | README Evidence, D1; T-001, T-002 |
| F16 | `THRESHOLD_REACHED` / `THRESHOLD_NOT_REACHED` (D16) | README API, D16; T-001 to T-004 |
| F17 | Section placed after `## Errors and refusals`; `sed` range ends at `## Coverage uploads` and drops it; only the negated disclaimer may contain "no risk" | D12, D13; T-004 AC1, AC3 |
| F18 | Kinds `REVISION_SCAN` (no audit), `FUTURE_KIND`, `pull_request` added; non-string severity now `UNMEASURED` (SDK addition) with rows | T-002 AC2, AC6, rule |
| F19 | Non-object outcome throws `TypeError("outcome must be a ReviewOutcome")` | D11; Order step 2; T-001 AC3 |
| F20 | Regex per type name on `dist/index.d.ts`; the README example compiles under `--strict` | T-001 AC1; T-004 AC5 |
| F21 | All 17 test names checked | T-002 AC7 |
| F22 | Kept as a pure-function test, labelled unreachable through `waitForReview`; reachable case in T-002 AC5 row 2 and T-003 AC6 | T-002 Notes |

## Audit round 2 resolutions

| Finding | Resolution | Where |
|---|---|---|
| R2-1 | `evaluateFailOn` joins the existing `../dist/index.js` import; `git diff -U0` may remove only lines of that statement, whose only change is the added name (supersedes F2's separate import) | T-003 AC9 |
| R2-2 | `pnpm lint` MUST exit 0 | T-001 AC12, T-002 AC7, T-003 AC10 |
| R2-3 | Sentence 8 narrowed to environment findings; new sentence 13 on code records of other commits, with a withheld finding, or unreadable, resting on the /docs/cli/ quote | T-004 AC2 items 8 and 13, Notes |
| R2-4 | Q-A1 answer recorded as a known SDK divergence | D18; T-002 Notes; Open questions |
| R2-5 | Unreadable environment findings give `UNMEASURED` / 4 whatever else reaches; precedence case added | D17; T-002 rule and AC6 (the round-2 instruction said AC5; the unreadable-findings cases live in AC6) |
| R2-6 | Example prints `Proofline request failed: ${error.status} ${error.title ?? error.type}` (`title` is `string \| undefined`) | T-004 code block, Notes |
| R2-7 | Goal table rows name the D8/D17 exit-4 SDK additions | README Goal |
| R2-8 | Apostrophe dropped from sentence 7; every item is checked with `grep -cxFf` / `grep -cFf` from a one-line file, so no shell quoting is involved | T-004 AC2 |
| R2-9 | Notes require re-export by name; `export *` named as the false-fail case | T-001 Notes |
| R2-10 | `timeoutMs` raised to `2_000` | T-003 AC8 |
| R2-11 | "round 0" corrected to "round 1" | T-002 Notes |
| Template | AC1 is grep-verified; AC4 range ends at the next heading and drops it | `projects/template/T-002-document-and-e2e.md` AC1, AC4 |
