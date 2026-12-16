---
id: T-001
title: "evaluateFailOn: completeness first, then pull-request open_items counts"
project: fail-on-parity
status: done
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
- [x] **AC1**: `import { evaluateFailOn } from "../dist/index.js"` MUST yield a value whose `typeof` is `"function"`, and for each name N of `FailOnSeverity`, `FailOnVerdict` and `FailOnResult`, the text of `dist/index.d.ts` MUST match the regular expression ``new RegExp(String.raw`export\s+(?:declare\s+)?(?:type|interface)\s+${N}\b|export\s+(?:type\s+)?\{[^}]*\b${N}\b[^}]*\}`)``. *(verified by: `test("fail-on is exported from the package entry point")` in `tests/fail-on.test.mjs`)*
- [x] **AC2**: Given an outcome of a PR review with COUNTS(0, 0) and status `"COMPLETED"`, when `evaluateFailOn` is called with each of `"serious"`, `"warning"`, `"CRITICAL"`, `"NOTE"`, `""` and `undefined` as `severity`, then each of the 6 calls MUST throw a `TypeError` whose `message` is `"failOn must be WARNING or SERIOUS"`. *(verified by: `test("fail-on refuses a severity other than WARNING or SERIOUS")`)*
- [x] **AC3**: When `evaluateFailOn` is called with `"SERIOUS"` and each of `undefined`, `null`, `"COMPLETED"`, `{}` and `{ status: 7 }` as `outcome`, then each of the 5 calls MUST throw a `TypeError` whose `message` is `"outcome must be a ReviewOutcome"`. *(verified by: `test("fail-on refuses an outcome that is not a ReviewOutcome")`)*
- [x] **AC4**: Given outcomes of a PR review with COUNTS(2, 2) and status `"INCOMPLETE"`, `"FAILED"` and `"STOPPED"`, when `evaluateFailOn` is called with `"WARNING"` and with `"SERIOUS"`, then all 6 results MUST be `verdict: "NOT_COMPLETE"`, `exitCode: 2`, `reason` = NOT_COMPLETE. *(verified by: `test("fail-on reports an unfinished review as not complete whatever it found")`)*
- [x] **AC5**: Given an outcome with status `"TIMED_OUT"` and `review: null`, when `evaluateFailOn` is called with `"SERIOUS"`, then the result MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = NO_READ. Given outcomes with status `"TIMED_OUT"` of a PR review with `status: "RUNNING"` and COUNTS(2, 2), and of the same review with `kind: "COMMIT"` and one finding (`severity: "SERIOUS"`, `lifecycle_state: "NEW"`), the results with `"SERIOUS"` MUST both be `verdict: "NOT_COMPLETE"`, `exitCode: 2`, `reason` = TIMED_OUT_READ. *(verified by: `test("fail-on reports a timed-out wait as unmeasured without a read and not complete after one")`)*
- [x] **AC6**: Given an outcome with status `"COMPLETED"` and `review: null`, when `evaluateFailOn` is called with `"WARNING"`, then the result MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = UNREADABLE. *(verified by: `test("fail-on reports a completed outcome without a review as unmeasured")`)*
- [x] **AC7**: Given a PR review changed to `kind: "REVISION_SCAN"`, with COUNTS(2, 2), and `audit_mode` set to `"CODE_ONLY"` and, separately, to `""`, when `evaluateFailOn` is called with `"SERIOUS"` on an outcome with status `"COMPLETED"` and on one with status `"TIMED_OUT"`, then all 4 results MUST be `verdict: "NOT_COMPLETE"`, `exitCode: 2`, `reason` = AUDIT. *(verified by: `test("fail-on reports a whole-repository review as not complete")`)*
- [x] **AC8**: Given outcomes with status `"COMPLETED"` of PR reviews with these counts, when `evaluateFailOn` is called with the given severity, then `verdict`, `exitCode` and `reason` MUST be exactly: *(verified by: `test("fail-on measures a completed pull-request review by its open_items counts alone")`)*

  | `open_findings` | `serious_findings` | severity | verdict | exitCode | reason |
  |---|---|---|---|---|---|
  | 0 | 0 | WARNING | THRESHOLD_NOT_REACHED | 0 | THRESHOLD_NOT_REACHED |
  | 0 | 0 | SERIOUS | THRESHOLD_NOT_REACHED | 0 | THRESHOLD_NOT_REACHED |
  | 1 | 0 | WARNING | THRESHOLD_REACHED | 3 | THRESHOLD_REACHED |
  | 1 | 0 | SERIOUS | THRESHOLD_NOT_REACHED | 0 | THRESHOLD_NOT_REACHED |
  | 3 | 1 | WARNING | THRESHOLD_REACHED | 3 | THRESHOLD_REACHED |
  | 3 | 1 | SERIOUS | THRESHOLD_REACHED | 3 | THRESHOLD_REACHED |
- [x] **AC9**: Given a COMPLETED PR review whose assessment holds one finding with `severity: "SERIOUS"`, `lifecycle_state: "NEW"`, `validation: "DISMISSED"`, and COUNTS(0, 0), when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be `"THRESHOLD_NOT_REACHED"`. Given a COMPLETED PR review with no findings in any assessment, COUNTS(1, 1) and `open_items.earlier_findings` holding one entry with `severity: "SERIOUS"`, then the verdict with `"SERIOUS"` MUST be `"THRESHOLD_REACHED"`. *(verified by: `test("fail-on on a pull request follows the server's counts, not the listed findings")`)*
- [x] **AC10**: For each severity S of `"WARNING"` and `"SERIOUS"`, with F the selected field (`open_findings` for WARNING, `serious_findings` for SERIOUS) and the other field set to `0`, given COMPLETED PR reviews where `open_items` is absent; is `null`; or has F set to `-1`, `1.5`, `"1"`, `null`, or removed, when `evaluateFailOn` is called with S, then all 14 results MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = NO_COUNTS. Only F is read: given `{ open_findings: "x", serious_findings: 1, accepted_risks: 0, not_assessed: [] }` the verdict with `"SERIOUS"` MUST be `"THRESHOLD_REACHED"`, and given `{ open_findings: 0, serious_findings: "x", accepted_risks: 0, not_assessed: [] }` the verdict with `"WARNING"` MUST be `"THRESHOLD_NOT_REACHED"`. *(verified by: `test("fail-on reports a pull-request review without usable open_items counts as unmeasured")`)*
- [x] **AC11**: For every call in AC4 to AC10 that returns, the result's `severity` MUST equal the `severity` argument, `Object.keys(result).sort()` MUST equal `["exitCode", "reason", "severity", "verdict"]`, and the `outcome` argument MUST be `deepStrictEqual` to a `structuredClone` of it taken before the call. *(verified by: `test("fail-on leaves the outcome unchanged and returns only its four fields")`, which loops over the inputs of AC4 to AC10, kept in one shared array in the test file)*
- [x] **AC12**: `pnpm lint` MUST exit 0; `node check-claims.mjs` MUST exit 0; `pnpm generate && git diff --exit-code -- src/schema.d.ts src/operations.ts` MUST exit 0; `git diff --numstat main -- tests/http.test.mjs` MUST print nothing. *(verified by: those commands, output recorded in `## QA`)*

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

### What changed
- `src/fail-on.ts` (new): `evaluateFailOn(outcome, severity)` and the types `FailOnSeverity`, `FailOnVerdict`, `FailOnResult`; steps 1 to 7 of the README's order of evaluation, with the eight fixed reason texts. Type-only import of `ReviewOutcome` from `./index.js`, so no runtime cycle.
- `src/index.ts`: re-exports the function and the three types by name (no `export *`).
- `tests/fail-on.test.mjs` (new): the 11 tests named in AC1 to AC11. The inputs of AC4 to AC10 live in one shared `cases` array; each AC test runs its slice (and asserts the slice size: 6, 3, 1, 4, 6, 2, 16), and the AC11 test loops over all 38.
- `tests/http.test.mjs` untouched.

### AC to test
| AC | Test |
|---|---|
| AC1 | `fail-on is exported from the package entry point` (typeof, plus the regex per type name on `dist/index.d.ts`) |
| AC2 | `fail-on refuses a severity other than WARNING or SERIOUS` |
| AC3 | `fail-on refuses an outcome that is not a ReviewOutcome` |
| AC4 | `fail-on reports an unfinished review as not complete whatever it found` |
| AC5 | `fail-on reports a timed-out wait as unmeasured without a read and not complete after one` |
| AC6 | `fail-on reports a completed outcome without a review as unmeasured` |
| AC7 | `fail-on reports a whole-repository review as not complete` |
| AC8 | `fail-on measures a completed pull-request review by its open_items counts alone` |
| AC9 | `fail-on on a pull request follows the server's counts, not the listed findings` |
| AC10 | `fail-on reports a pull-request review without usable open_items counts as unmeasured` |
| AC11 | `fail-on leaves the outcome unchanged and returns only its four fields` |
| AC12 | the commands; all exit 0 locally, and `git diff --numstat main -- tests/http.test.mjs` prints nothing |

Each test fails without the change: without the export, `evaluateFailOn` is `undefined` in `dist/index.js`, so AC1's `typeof` check and every call in AC2 to AC11 fail (AC2/AC3 get a `TypeError` with the wrong message, `evaluateFailOn is not a function`).

Self-check: `pnpm generate` + diff of generated files clean; `pnpm lint`, `pnpm typecheck`, `node check-claims.mjs` exit 0; `pnpm build && pnpm test`: 123 tests, 122 pass, 1 fail (the known Windows baseline `generated v2 methods carry revisions from reads into conditional writes`, `spawnSync pnpm ENOENT`).

### Decisions made
1. **Step 8 placeholder.** Until T-002 lands, a COMPLETED review whose `kind` is not `PULL_REQUEST` returns `UNMEASURED` / 4 with reason UNREADABLE (a failing exit, never reported as below the threshold). The task leaves this unspecified; T-002 replaces it.
2. **`audit_mode` "present".** Treated as set when the value is neither `undefined` nor `null`. JSON cannot carry `undefined`, so this matches the CLI's `raw.get("audit_mode").is_some_and(|mode| !mode.is_null())` for every body a server can send; a hand-built `{ audit_mode: undefined }` counts as absent.
3. **Non-object `review`.** Wherever the order says "review null" or "not a non-null object", any non-object value (`undefined`, a string, ...) is treated the same as `null`: on `TIMED_OUT` it gives `UNMEASURED` / NO_READ, on `COMPLETED` `UNMEASURED` / UNREADABLE, and it never triggers the audit check.
4. **Unknown status strings.** Any `status` string other than `COMPLETED` and `TIMED_OUT` (including ones not in `ReviewStatus`) gives `NOT_COMPLETE` / 2, as step 5 says literally; this matches the CLI, where only `Completed` is measured.
5. **`open_items` shape.** Any non-null object is read for the selected field only; an array or other object lacking a usable selected field gives NO_COUNTS.

### Questions for the human
None.

## Review

**Verdict: approve.** I reviewed and tested commit `fc478328ebfda0c4f561c81aa581fbcf7fcc5074` on `project/fail-on-parity`.

Self-check at fc47832 (pnpm 12.19.0): `pnpm install --frozen-lockfile` 0; `pnpm generate` 0 and `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `git diff --numstat main -- tests/http.test.mjs` printed nothing; `pnpm build` 0; `pnpm test` ran 123 tests: 122 passed and 1 failed. The failure is the known Windows baseline (`generated v2 methods carry revisions from reads into conditional writes`, `spawnSync pnpm ENOENT`), so the run is green.

What I checked:
- **Correctness and order.** `evaluateFailOn` follows README steps 1 to 7 in order. Step 1 checks severity, step 2 checks the outcome shape, step 3 checks for an audit (before completeness), step 4 handles `TIMED_OUT` with and without a read, step 5 handles any status other than `COMPLETED`, step 6 handles a null review, and step 7 reads the selected PR count, which must be a non-negative safe integer. Edge cases: `audit_mode: ""` counts as set; `open_items` as an array, `null` or absent gives NO_COUNTS; only the selected field is read; the outcome is never written to. The 8 reason texts match the table character for character, both in `src/fail-on.ts` and in the test's own copy.
- **CLI parity at be3604a.** Fetched raw from `src/lib.rs` and `src/severity.rs`. In `show`, `raw.get("audit_mode").is_some_and(|mode| !mode.is_null())` runs before the state match and returns `NotComplete`. A last read that is not complete returns `NotComplete`, and no read at all returns `Unavailable`. In `ci_verdict`: `Incomplete | Failed | Stopped` give `NotComplete`; `(Some(_), None)` gives `Unavailable`; the selected field is `open_findings` (Warning) or `serious_findings` (Serious), and `count > 0` gives `ThresholdReached`. `review_verdict` compares `detail.kind == "PULL_REQUEST"` exactly. `parse_threshold` accepts exactly `WARNING` and `SERIOUS`. The SDK matches all of these. The SDK additions (D8: malformed counts, and a null review on COMPLETED) give 4 and are labelled as SDK additions.
- **Contract.** `CustomerReviewDetail.open_items` is `OpenItemsView | null` and not required. `OpenItemsView.open_findings` and `serious_findings` are required `uint` integers. `audit_mode` and `kind` exist. The code relies on no field outside the contract.
- **SDK rules.** The new names (`evaluateFailOn`, `isObject`, `result`, `REASONS`, `EXIT_CODES`, the 3 types) avoid the words `safe`, `passed` and `clean`. No reason text calls THRESHOLD_NOT_REACHED safe or no risk, and none calls an excluded finding "not open". The doc comment contains the negated disclaimer only, which D12 allows. The function sends no request. Generated files are unchanged.
- **Tests.** All 11 test names match the ACs exactly. The slice counts match the ACs: AC4 6, AC5 3, AC6 1, AC7 4, AC8 6, AC9 2, AC10 16, which is 38 in total, and AC11 loops over all 38. Every row with an exit code asserts verdict, exitCode and reason. AC9 and the two "only F is read" rows assert the verdict only, as their ACs say. Each test fails without the change, and I checked them against likely wrong implementations:
  - a truthy `audit_mode` check fails the `""` rows;
  - reading both count fields fails the "x" rows;
  - `typeof === "number"` instead of the safe-integer check fails the `-1` and `1.5` rows;
  - checking completeness before audits fails the AC7 TIMED_OUT rows.
- **Exports.** `src/index.ts` re-exports by name. The AC1 regex matches the `export type { … } from "./fail-on.js"` line in `dist/index.d.ts`. `src/fail-on.ts` imports `ReviewOutcome` with a type-only import, so there is no runtime cycle.
- **Placeholder (dev decision 1).** A COMPLETED review whose kind is not `PULL_REQUEST` returns `UNMEASURED` / 4 / UNREADABLE. No T-001 test or AC asserts this result. The only T-001 inputs of kinds other than `PULL_REQUEST` are AC5's COMMIT row, which is `TIMED_OUT` and settled at step 4, and AC7's REVISION_SCAN rows, which have `audit_mode` set and are settled at step 3. T-002 can replace the fallback without touching T-001's ACs or tests. It is a failing exit, so it is never reported as a pass, and the project ships in one PR, so it is never released.

Findings (none blocking):
1. **Minor, for T-002: test label prefixes could collide.** In `tests/fail-on.test.mjs`, `run(prefix)` picks cases by label prefixes (`"AC4 "` … `"AC10 "`) and asserts exact slice counts. T-002 must add its inputs to the same `cases` array. If T-002 labels them `"AC4 …"`, `"AC5 …"` or `"AC6 …"` by its own AC numbers, they join T-001's slices: `run("AC4 ")` would return more than 6 and T-001's tests would fail. T-002 is not forced to change T-001's tests, because a distinct prefix such as `"T-002 AC4 …"` avoids the clash. The T-002 dev should be told to use one.
2. **Minor, temporary: the placeholder reason text is wrong.** On the step-8 fallback, the result says "the review's findings could not be read", which is untrue for a well-formed COMMIT review. No test asserts it and T-002 replaces it, so this needs no change. It only needs to be gone when T-002 lands.

History:
- Round 1 (fc47832): approve, 0 blocking, 2 minor notes for T-002.

## QA

Commit: `fc478328ebfda0c4f561c81aa581fbcf7fcc5074` (working tree, task file only modified). pnpm 12.19.0.

Full suite: `pnpm install --frozen-lockfile` ok; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `pnpm build` 0; `pnpm test`: tests 123, pass 122, fail 1. The one failure is the known Windows baseline (`spawnSync pnpm ENOENT`). Green.

Each AC run alone with `node --test --test-name-pattern="^<exact name>$" tests/fail-on.test.mjs`: every one printed `tests 1, pass 1, fail 0`. I read the test source against each AC and found no gap:
- AC1: `typeof` is function; the AC's regex is applied to `dist/index.d.ts` for all 3 type names.
- AC2: 6 severities, TypeError with the exact message. AC3: 5 outcomes, TypeError with the exact message.
- AC4 to AC10: slice sizes are asserted as 6, 3, 1, 4, 6, 2, 16. Every row with an exit code asserts verdict, exitCode and the exact reason text. AC9 and the two "only F is read" rows assert the verdict only, as the ACs say.
- AC11: loops over all 38 inputs; checks `severity`, the sorted keys and `deepEqual` against the `structuredClone` taken before the call.

AC12: `pnpm lint` 0; `node check-claims.mjs` 0; `pnpm generate` 0 then `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0; `git diff --numstat main -- tests/http.test.mjs` printed nothing.

E2E: none in T-001.

Edge probe (not in the ACs): a `TIMED_OUT` outcome whose read review is `COMPLETED` PR with COUNTS(2, 2), severity SERIOUS, gives `NOT_COMPLETE` / 2 / TIMED_OUT_READ. The same review with status `COMPLETED` gives `THRESHOLD_REACHED` / 3. This follows README step 4 (any read after a timeout is not complete). Note for the lead: this is a race outcome, so it is not an SDK-rule problem.

QA-APPROVED: fc478328ebfda0c4f561c81aa581fbcf7fcc5074
