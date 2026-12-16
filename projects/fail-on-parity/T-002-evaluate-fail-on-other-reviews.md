---
id: T-002
title: evaluateFailOn for reviews that are not pull requests
project: fail-on-parity
status: ready
depends_on: [T-001]
size: S
touches: [src/fail-on.ts, tests/fail-on.test.mjs]
description: Measure a completed review of any kind other than PULL_REQUEST by its unresolved findings, as the CLI's findings_reach, code_assessment and Severity::reached_by do.
---

## TLDR
For a COMPLETED outcome whose `review.kind` is not exactly `"PULL_REQUEST"` (and has no `audit_mode`), `evaluateFailOn` counts every environment finding, and every finding of a decodable code record of the reviewed commits, whose `lifecycle_state` is not `"RESOLVED"` and whose severity reaches the threshold, with the CLI's severity ranking (decision D6).

## Objective
Parity with `review_verdict` → `outcome::findings_reach` in the CLI at `be3604a1e7ae2f23758064ccee974476d236e9d5` ("other reviews have no finding decisions, so their unresolved findings count"). Steps 1 to 7 of the README's order of evaluation (T-001) still run first; this task implements step 8.

The rule (`src/outcome.rs`, `src/model.rs`, `src/severity.rs`):
- **Environment findings.** Every entry of `review.assessments[i].findings` for every assessment, whatever its `status`. If any assessment's `findings` is not an array, or any entry is not an object whose `severity` and `lifecycle_state` are both strings, the result is `UNMEASURED` / 4 with `reason` UNREADABLE (SDK addition, D8: the CLI fails decode and exits 1). This check wins: unreadable environment findings give `UNMEASURED` / 4 even when another assessment or the code record holds a finding that reaches the threshold (D17).
- **Code findings.** The findings of `review.code_assessment` count only when the record is decodable and of the reviewed commits. Decodable: `code_assessment` is a non-null object; `id` is a string; `head_commit_sha` and `base_commit_sha` are non-empty strings; `status` is one of `"PENDING"`, `"RUNNING"`, `"COMPLETED"`, `"INCOMPLETE"`, `"EXCLUDED"`; `findings` is an array whose every entry is an object with string `severity`, `lifecycle_state` and `risk_domain`. Of the reviewed commits: its `head_commit_sha` equals `review.head_commit_sha` case-insensitively, or `review.head_commit_sha` is not a string; likewise for `base_commit_sha`; and no finding has `risk_domain === "[withheld: environment value]"`. A record that fails any condition is ignored (its findings are not counted, and it never makes the result `UNMEASURED`), as the CLI's untagged `CodeAssessmentRead` does. The record's `status` beyond decoding does not matter: a partial (`INCOMPLETE`) record counts.
- **Reaching.** A counted finding reaches the threshold when its `lifecycle_state` is not exactly `"RESOLVED"` and its `severity` reaches it: `"NOTE"` and `"WARNING"` rank as WARNING; `"SERIOUS"` and `"CRITICAL"` rank as SERIOUS; any other string (including `""` and lowercase spellings) reaches every threshold. WARNING is reached by both ranks; SERIOUS only by the SERIOUS rank.
- `validation`, `latest_validation` and `open_items` play no part.
- Result: some finding reaches → `THRESHOLD_REACHED` / 3 / reason THRESHOLD_REACHED; none → `THRESHOLD_NOT_REACHED` / 0 / reason THRESHOLD_NOT_REACHED (reason texts from T-001; the THRESHOLD_NOT_REACHED text says "no finding that fail-on counts", D7).

Constraints from the SDK rules: leaving out a `RESOLVED` finding MUST NOT be described as proof of a fix (README text is T-004); no new name contains `safe`, `passed` or `clean`.

Fixtures: "a COMMIT review" is T-001's PR review with `kind: "COMMIT"`, `head_commit_sha: "a".repeat(40)`, `base_commit_sha: "b".repeat(40)`, in an outcome with status `"COMPLETED"`. "A finding (S, L)" is a `CustomerFinding` with `severity` S, `lifecycle_state` L, `risk_domain: "logic"` and the other required fields filled as in the `tests/http.test.mjs` test `"shared finding vocabulary survives review decode"`. "A code record (H, B, X)" is `{ id: "00000000-0000-7000-8000-000000000005", head_commit_sha: H, base_commit_sha: B, status: X, incompleteness_kind: null, findings: [...] }`.

## Non-goals
- Honouring `validation` on non-pull-request reviews (the CLI does not; D6).
- Measuring `investigation_findings` (the CLI's `findings_reach` does not read them).
- Any change to `waitForReview`'s completeness reading.

## Acceptance criteria
- [ ] **AC1**: Given a COMMIT review whose single assessment holds exactly one finding (S, L) and which has no `code_assessment`, when `evaluateFailOn` is called with the threshold T, then `verdict` and `exitCode` MUST be: *(verified by: `test("fail-on counts unresolved findings of a review that is not a pull request")`)*

  | S | L | T | verdict | exitCode |
  |---|---|---|---|---|
  | SERIOUS | NEW | SERIOUS | THRESHOLD_REACHED | 3 |
  | SERIOUS | NEW | WARNING | THRESHOLD_REACHED | 3 |
  | WARNING | NEW | WARNING | THRESHOLD_REACHED | 3 |
  | WARNING | UNCHANGED | SERIOUS | THRESHOLD_NOT_REACHED | 0 |
  | SERIOUS | REINTRODUCED | SERIOUS | THRESHOLD_REACHED | 3 |
  | SERIOUS | RESOLVED | WARNING | THRESHOLD_NOT_REACHED | 0 |
  | CRITICAL | NEW | SERIOUS | THRESHOLD_REACHED | 3 |
  | NOTE | NEW | WARNING | THRESHOLD_REACHED | 3 |
  | NOTE | NEW | SERIOUS | THRESHOLD_NOT_REACHED | 0 |
  | `""` | NEW | SERIOUS | THRESHOLD_REACHED | 3 |
  | `serious` | NEW | SERIOUS | THRESHOLD_REACHED | 3 |
  | FUTURE | NEW | SERIOUS | THRESHOLD_REACHED | 3 |
  | SERIOUS | `resolved` | SERIOUS | THRESHOLD_REACHED | 3 |

  and the same review with an empty `findings` array MUST give `THRESHOLD_NOT_REACHED` / 0 for both thresholds.
- [ ] **AC2**: Given the review kinds `"DEPLOYMENT"`, `"PATCH"`, `"FILES"`, `"MERGE_GROUP"`, `"REVISION_SCAN"` (with no `audit_mode` property), `"FUTURE_KIND"` and `"pull_request"`, each otherwise identical to the first AC1 row and each also carrying COUNTS(0, 0) from T-001, when `evaluateFailOn` is called with `"SERIOUS"`, then each of the 7 verdicts MUST be `"THRESHOLD_REACHED"`. *(verified by: `test("fail-on uses unresolved findings for every kind but PULL_REQUEST")`)*
- [ ] **AC3**: Given a COMMIT review whose assessment has `status: "INCOMPLETE"` and holds a finding (SERIOUS, NEW), wrapped in an outcome with status `"COMPLETED"`, when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be `"THRESHOLD_REACHED"`. *(verified by: `test("fail-on counts findings of every assessment of a completed non-pull-request review")`)*
- [ ] **AC4**: Given a COMMIT review with one finding (SERIOUS, NEW) whose `validation` is `"DISMISSED"` and `latest_validation` is `{ validation: "DISMISSED", recorded_at: "2026-12-01T00:00:00Z", source: "UI" }`, and with `open_items: { open_findings: 0, serious_findings: 0, accepted_risks: 1, not_assessed: [] }`, when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be `"THRESHOLD_REACHED"`; and given a COMMIT review with no findings and COUNTS(5, 5), then the verdict with `"SERIOUS"` MUST be `"THRESHOLD_NOT_REACHED"`. *(verified by: `test("fail-on ignores finding decisions and open_items on a review that is not a pull request")`)*
- [ ] **AC5**: Given a COMMIT review (review head and base as given below) with one `COMPLETED` assessment that has no findings, and a code record (H, B, X) holding one finding (SERIOUS, NEW) plus the extra finding given, when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be: *(verified by: `test("fail-on counts code findings only from a decodable code record of the reviewed commits")`)*

  | H | B | X | review head / base | extra code finding or change | verdict |
  |---|---|---|---|---|---|
  | `"A".repeat(40)` | `"B".repeat(40)` | COMPLETED | `"a".repeat(40)` / `"b".repeat(40)` | none | THRESHOLD_REACHED |
  | `"a".repeat(40)` | `"b".repeat(40)` | INCOMPLETE, with `incompleteness_kind: "EVIDENCE_UNAVAILABLE"` | `"a".repeat(40)` / `"b".repeat(40)` | none | THRESHOLD_REACHED |
  | `"c".repeat(40)` | `"b".repeat(40)` | COMPLETED | `"a".repeat(40)` / `"b".repeat(40)` | none | THRESHOLD_NOT_REACHED |
  | `"a".repeat(40)` | `"c".repeat(40)` | COMPLETED | `"a".repeat(40)` / `"b".repeat(40)` | none | THRESHOLD_NOT_REACHED |
  | `"c".repeat(40)` | `"c".repeat(40)` | COMPLETED | `null` / `null` | none | THRESHOLD_REACHED |
  | `""` | `"b".repeat(40)` | COMPLETED | `null` / `"b".repeat(40)` | none | THRESHOLD_NOT_REACHED |
  | `"a".repeat(40)` | `"b".repeat(40)` | FUTURE | `"a".repeat(40)` / `"b".repeat(40)` | none | THRESHOLD_NOT_REACHED |
  | `"a".repeat(40)` | `"b".repeat(40)` | COMPLETED | `"a".repeat(40)` / `"b".repeat(40)` | (WARNING, NEW) with `risk_domain: "[withheld: environment value]"` | THRESHOLD_NOT_REACHED |
  | `"a".repeat(40)` | `"b".repeat(40)` | COMPLETED | `"a".repeat(40)` / `"b".repeat(40)` | `findings` replaced by `"x"` | THRESHOLD_NOT_REACHED |
  | `"a".repeat(40)` | `"b".repeat(40)` | COMPLETED | `"a".repeat(40)` / `"b".repeat(40)` | a `null` entry added to `findings` | THRESHOLD_NOT_REACHED |

  Every row's `exitCode` MUST be 3 for THRESHOLD_REACHED and 0 for THRESHOLD_NOT_REACHED (never 4). The same review with `assessments: []`, `assessment_count: 0` and the first row's code record MUST also give `"THRESHOLD_REACHED"`.
- [ ] **AC6**: Given a COMMIT review in which one assessment's `findings` is `null`; or `{}`; or an array containing `null`; or an array containing a finding whose `severity` is `7`; or one whose `severity` property is removed; or one whose `lifecycle_state` property is removed, when `evaluateFailOn` is called with `"WARNING"`, then each of the 6 results MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = UNREADABLE (T-001). Precedence (D17): given a COMMIT review with two assessments, the first with `findings: null` and the second holding a finding (SERIOUS, NEW), plus the first AC5 row's code record holding a finding (SERIOUS, NEW), when `evaluateFailOn` is called with `"SERIOUS"`, then the result MUST also be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = UNREADABLE. *(verified by: `test("fail-on reports unreadable environment findings as unmeasured")`)*
- [ ] **AC7**: Each of the 11 test names listed in T-001's ACs and the 6 test names listed in this task's ACs MUST appear exactly once in `tests/fail-on.test.mjs`, and `pnpm build && pnpm test` MUST be green as defined in `projects/README.md` ("Toolchain", "Known baseline failure on Windows"); `pnpm lint` MUST exit 0; `node check-claims.mjs` MUST exit 0. *(verified by: `grep -cF` for each of the 17 names printing `1`, plus those commands, output recorded in `## QA`)*

## Tests
### Unit
In `tests/fail-on.test.mjs`, one `test(...)` per AC1 to AC6 with the names above; table rows run in a loop with the row as the assertion message. Add every AC1 to AC6 input to T-001's shared array so T-001's AC11 test (non-mutation, four keys) covers them too.

### Integration
None in this task (T-003).

### E2E
None in this task (T-004).

## Notes
- The SDK's private `codeAssessment` in `src/index.ts` does the id, SHA, status and findings-array checks but returns `null` whenever environment assessments exist (`assessment_count !== 0`), so it cannot be reused as-is: the CLI counts code findings beside environment ones ("including those of a partial code-only assessment beside complete environments", https://proofline.sh/docs/ci/). Write a matcher in `src/fail-on.ts` or factor the shared checks out of `codeAssessment` without changing its behaviour.
- **Known SDK divergence (D18, from the spec-auditor's round-2 answer to Q-A1).** The CLI's `Finding` in `src/model.rs` at `be3604a1e7ae2f23758064ccee974476d236e9d5` also requires `id` (a UUID), `claim` and `impact` (strings) and `evidence_refs` (an array of objects with string `kind` and `label`, whose optional fields must have the right type when present); optional `remediation` and `rule_refs` must have the right type when present. Its `CodeAssessment` also requires `id` to be a UUID and `reason_codes` to be null, absent or an array of strings. The SDK checks only the fields in the rule above. So when a code record lacks one of the other fields or mistypes it, the CLI ignores the whole record and the SDK counts its findings; when an environment finding does, the CLI exits 1 and the SDK measures it. The contract makes every one of these fields required on `CustomerFinding`, so a server that conforms to it never produces this case.
- AC5's withheld row is CLI parity: one withheld code finding removes every code finding from the count, so a review can be `THRESHOLD_NOT_REACHED` while its code record lists a finding. AC5's `"x"` and `null`-entry rows are parity with the CLI's untagged decode (the record is ignored); in round 1 they were wrongly specified as `UNMEASURED`.
- AC6's precedence row is an SDK decision (D17); the CLI never reaches it because its decode fails first.
- AC6 is an SDK addition (D8): the CLI's `Assessment.findings: Vec<Finding>` decode fails on these and exits 1.
- AC3's input (an `INCOMPLETE` assessment inside a `COMPLETED` outcome) cannot come from `waitForReview`, whose `terminal` would make the outcome `INCOMPLETE`. It is kept as a pure-function test of "whatever its status"; the reachable case is AC5's partial-code row.
- The CLI's `reached_by` is not tested there for `"FUTURE"` against SERIOUS, but follows from `is_none_or`; the `""` row is tested in the CLI.

## Dev notes

## Review

## QA
