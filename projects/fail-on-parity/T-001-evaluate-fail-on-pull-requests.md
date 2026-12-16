---
id: T-001
title: "evaluateFailOn: completeness first, then pull-request open_items counts"
project: fail-on-parity
status: ready
depends_on: []
size: M
touches: [src/fail-on.ts, src/index.ts, tests/fail-on.test.mjs]
description: Export a pure evaluateFailOn(outcome, severity) that returns the CLI's --fail-on verdict and exit code for unfinished outcomes, whole-repository reviews and pull-request reviews.
---

## TLDR
Add and export `evaluateFailOn(outcome: ReviewOutcome, severity: "WARNING" | "SERIOUS"): FailOnResult` and its types, implementing steps 1 to 7 of the project README's "Order of evaluation" (CLI `show` and `ci_verdict`). Reviews of other kinds (step 8) are T-002; the `waitForReview` option is T-003.

## Objective
A CI script holding a `ReviewOutcome` gets the CLI's verdict and exit code (decisions D1 to D5, D7 to D11, D14 and D16 in the project README). Constraints from the SDK rules: no new property, method or function name contains `safe`, `passed` or `clean` (`check-claims.mjs`); no reason text describes `THRESHOLD_NOT_REACHED` as safe or no risk, or calls an excluded finding "not open" (D7); `evaluateFailOn` sends no request; generated files are untouched.

Fixed reason texts (exact strings):

| Key | `reason` |
|---|---|
| THRESHOLD_REACHED | `the review has an open finding at or above the fail-on severity` |
| THRESHOLD_NOT_REACHED | `the review completed and no finding that fail-on counts reached the fail-on severity` |
| NOT_COMPLETE | `the review did not complete, so its findings are not its whole result` |
| AUDIT | `a whole-repository review keeps its findings in its report, so fail-on does not measure it` |
| NO_READ | `no read of the review answered before timeoutMs, so fail-on could not be measured` |
| TIMED_OUT_READ | `the review had not finished when timeoutMs passed, so its findings are not its whole result` |
| NO_COUNTS | `the completed review has no open_items counts, so fail-on could not be measured` |
| UNREADABLE | `the review's findings could not be read, so fail-on could not be measured` |

Fixtures used in the ACs:
- "a PR review": the `review()` shape of `tests/http.test.mjs` (`kind: "PULL_REQUEST"`, one `COMPLETED` assessment with `findings: []`, no `audit_mode`, no `code_assessment`), copied into the new test file.
- "COUNTS(o, s)": `open_items: { open_findings: o, serious_findings: s, accepted_risks: 0, not_assessed: [] }`.
- "an outcome of R with status X": the plain object `{ status: X, reviewUrl: "https://proofline.test/r", review: R, gaps: [], reason: null }`.

## Non-goals
- Reviews whose `kind` is not `PULL_REQUEST` (T-002). Until T-002 lands, their result is unspecified.
- `WaitOptions.failOn` and `ReviewOutcome.failOn` (T-003).
- Reading `open_items_observation`, `merge_gate` or `open_items.earlier_findings` rows.

## Acceptance criteria
- [ ] **AC1**: `import { evaluateFailOn } from "../dist/index.js"` MUST yield a value whose `typeof` is `"function"`, and for each name N of `FailOnSeverity`, `FailOnVerdict` and `FailOnResult`, the text of `dist/index.d.ts` MUST match the regular expression ``new RegExp(String.raw`export\s+(?:declare\s+)?(?:type|interface)\s+${N}\b|export\s+(?:type\s+)?\{[^}]*\b${N}\b[^}]*\}`)``. *(verified by: `test("fail-on is exported from the package entry point")` in `tests/fail-on.test.mjs`)*
- [ ] **AC2**: Given an outcome of a PR review with COUNTS(0, 0) and status `"COMPLETED"`, when `evaluateFailOn` is called with each of `"serious"`, `"warning"`, `"CRITICAL"`, `"NOTE"`, `""` and `undefined` as `severity`, then each of the 6 calls MUST throw a `TypeError` whose `message` is `"failOn must be WARNING or SERIOUS"`. *(verified by: `test("fail-on refuses a severity other than WARNING or SERIOUS")`)*
- [ ] **AC3**: When `evaluateFailOn` is called with `"SERIOUS"` and each of `undefined`, `null`, `"COMPLETED"`, `{}` and `{ status: 7 }` as `outcome`, then each of the 5 calls MUST throw a `TypeError` whose `message` is `"outcome must be a ReviewOutcome"`. *(verified by: `test("fail-on refuses an outcome that is not a ReviewOutcome")`)*
- [ ] **AC4**: Given outcomes of a PR review with COUNTS(2, 2) and status `"INCOMPLETE"`, `"FAILED"` and `"STOPPED"`, when `evaluateFailOn` is called with `"WARNING"` and with `"SERIOUS"`, then all 6 results MUST be `verdict: "NOT_COMPLETE"`, `exitCode: 2`, `reason` = NOT_COMPLETE. *(verified by: `test("fail-on reports an unfinished review as not complete whatever it found")`)*
- [ ] **AC5**: Given an outcome with status `"TIMED_OUT"` and `review: null`, when `evaluateFailOn` is called with `"SERIOUS"`, then the result MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = NO_READ. Given outcomes with status `"TIMED_OUT"` of a PR review with `status: "RUNNING"` and COUNTS(2, 2), and of the same review with `kind: "COMMIT"` and one finding (`severity: "SERIOUS"`, `lifecycle_state: "NEW"`), the results with `"SERIOUS"` MUST both be `verdict: "NOT_COMPLETE"`, `exitCode: 2`, `reason` = TIMED_OUT_READ. *(verified by: `test("fail-on reports a timed-out wait as unmeasured without a read and not complete after one")`)*
- [ ] **AC6**: Given an outcome with status `"COMPLETED"` and `review: null`, when `evaluateFailOn` is called with `"WARNING"`, then the result MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = UNREADABLE. *(verified by: `test("fail-on reports a completed outcome without a review as unmeasured")`)*
- [ ] **AC7**: Given a PR review changed to `kind: "REVISION_SCAN"`, with COUNTS(2, 2), and `audit_mode` set to `"CODE_ONLY"` and, separately, to `""`, when `evaluateFailOn` is called with `"SERIOUS"` on an outcome with status `"COMPLETED"` and on one with status `"TIMED_OUT"`, then all 4 results MUST be `verdict: "NOT_COMPLETE"`, `exitCode: 2`, `reason` = AUDIT. *(verified by: `test("fail-on reports a whole-repository review as not complete")`)*
- [ ] **AC8**: Given outcomes with status `"COMPLETED"` of PR reviews with these counts, when `evaluateFailOn` is called with the given severity, then `verdict`, `exitCode` and `reason` MUST be exactly: *(verified by: `test("fail-on measures a completed pull-request review by its open_items counts alone")`)*

  | `open_findings` | `serious_findings` | severity | verdict | exitCode | reason |
  |---|---|---|---|---|---|
  | 0 | 0 | WARNING | THRESHOLD_NOT_REACHED | 0 | THRESHOLD_NOT_REACHED |
  | 0 | 0 | SERIOUS | THRESHOLD_NOT_REACHED | 0 | THRESHOLD_NOT_REACHED |
  | 1 | 0 | WARNING | THRESHOLD_REACHED | 3 | THRESHOLD_REACHED |
  | 1 | 0 | SERIOUS | THRESHOLD_NOT_REACHED | 0 | THRESHOLD_NOT_REACHED |
  | 3 | 1 | WARNING | THRESHOLD_REACHED | 3 | THRESHOLD_REACHED |
  | 3 | 1 | SERIOUS | THRESHOLD_REACHED | 3 | THRESHOLD_REACHED |
- [ ] **AC9**: Given a COMPLETED PR review whose assessment holds one finding with `severity: "SERIOUS"`, `lifecycle_state: "NEW"`, `validation: "DISMISSED"`, and COUNTS(0, 0), when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be `"THRESHOLD_NOT_REACHED"`. Given a COMPLETED PR review with no findings in any assessment, COUNTS(1, 1) and `open_items.earlier_findings` holding one entry with `severity: "SERIOUS"`, then the verdict with `"SERIOUS"` MUST be `"THRESHOLD_REACHED"`. *(verified by: `test("fail-on on a pull request follows the server's counts, not the listed findings")`)*
- [ ] **AC10**: For each severity S of `"WARNING"` and `"SERIOUS"`, with F the selected field (`open_findings` for WARNING, `serious_findings` for SERIOUS) and the other field set to `0`, given COMPLETED PR reviews where `open_items` is absent; is `null`; or has F set to `-1`, `1.5`, `"1"`, `null`, or removed, when `evaluateFailOn` is called with S, then all 14 results MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = NO_COUNTS. Only F is read: given `{ open_findings: "x", serious_findings: 1, accepted_risks: 0, not_assessed: [] }` the verdict with `"SERIOUS"` MUST be `"THRESHOLD_REACHED"`, and given `{ open_findings: 0, serious_findings: "x", accepted_risks: 0, not_assessed: [] }` the verdict with `"WARNING"` MUST be `"THRESHOLD_NOT_REACHED"`. *(verified by: `test("fail-on reports a pull-request review without usable open_items counts as unmeasured")`)*
- [ ] **AC11**: For every call in AC4 to AC10 that returns, the result's `severity` MUST equal the `severity` argument, `Object.keys(result).sort()` MUST equal `["exitCode", "reason", "severity", "verdict"]`, and the `outcome` argument MUST be `deepStrictEqual` to a `structuredClone` of it taken before the call. *(verified by: `test("fail-on leaves the outcome unchanged and returns only its four fields")`, which loops over the inputs of AC4 to AC10, kept in one shared array in the test file)*
- [ ] **AC12**: `pnpm lint` MUST exit 0; `node check-claims.mjs` MUST exit 0; `pnpm generate && git diff --exit-code -- src/schema.d.ts src/operations.ts` MUST exit 0; `git diff --numstat main -- tests/http.test.mjs` MUST print nothing. *(verified by: those commands, output recorded in `## QA`)*

## Tests
### Unit
All in a new `tests/fail-on.test.mjs`, importing `evaluateFailOn` from `../dist/index.js`. Outcomes are plain objects built in the test (copy the small `review()` / `assessment()` shape; do not import from `tests/http.test.mjs`). One `test(...)` per AC1 to AC11 with the names above (11 tests); table rows run in a loop with the row as the assertion message.

### Integration
None in this task: `evaluateFailOn` sends no request. T-003 proves it through `waitForReview`.

### E2E
None in this task (T-004).

## Notes
- Parity source: `show`, `ci_verdict` and `review_verdict` in `src/lib.rs` of https://github.com/prooflinedev/cli at `be3604a1e7ae2f23758064ccee974476d236e9d5` (project README, Evidence). AC5's read case follows `proofline review` (`show` returns `NotComplete` for a last read that is still running), for every kind (D14).
- SDK additions, not CLI parity (D8): AC6 and the malformed rows of AC10 (`-1`, `1.5`, `"1"`, `null`, removed field). The CLI fails decode on those and exits 1. The absent and `null` `open_items` rows are CLI parity (`(Some(_), None) => Verdict::Unavailable`).
- Put the implementation in `src/fail-on.ts` and re-export the function and its three types **by name** from `src/index.ts` (for example `export { evaluateFailOn } from "./fail-on.js"; export type { FailOnSeverity, FailOnVerdict, FailOnResult } from "./fail-on.js";`). An `export * from "./fail-on.js"` emits no type name into `dist/index.d.ts` and fails AC1's regex. `ReviewOutcome` stays in `src/index.ts`; a type-only import from `./index.js` in `src/fail-on.ts` avoids a runtime cycle.
- "Non-negative safe integer" means `Number.isSafeInteger(value) && value >= 0`.
- `audit_mode` counts as set when the property is present and not `null` (CLI: `raw.get("audit_mode").is_some_and(|mode| !mode.is_null())`), so `""` is set. The contract gives `audit_mode` only on whole-repository reviews, hence `kind: "REVISION_SCAN"` in AC7.

## Dev notes

## Review

## QA
