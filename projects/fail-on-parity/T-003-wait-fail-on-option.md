---
id: T-003
title: waitForReview accepts failOn, proved against the mock server
project: fail-on-parity
status: done
depends_on: [T-001, T-002]
size: S
touches: [src/index.ts, tests/http.test.mjs]
description: Add WaitOptions.failOn and the optional ReviewOutcome.failOn, set from evaluateFailOn on every returned outcome, with integration tests against the in-process mock server.
---

## TLDR
`waitForReview(org, id, { failOn: "SERIOUS" })` returns its usual outcome plus `failOn: FailOnResult`, equal to `evaluateFailOn(outcome, "SERIOUS")`, on every outcome it returns (decision D2).

## Objective
The human chose both surfaces (D2). The option lets a CI script do the CLI's job in one call; the pure function stays for outcomes the caller already holds. Shape (project README, "API"):
- `WaitOptions.failOn?: FailOnSeverity`.
- `ReviewOutcome.failOn?: FailOnResult`, an own property only when `failOn` was passed.
- Overload: when `options.failOn` is given, the return type is `Promise<ReviewOutcome & { failOn: FailOnResult }>`.
- A `failOn` that is present (not `undefined`) and not exactly `"WARNING"` or `"SERIOUS"` throws `TypeError("failOn must be WARNING or SERIOUS")` before any request.

Constraints from the SDK rules: no new name contains `safe`, `passed` or `clean`; the option sends no request of its own (the same GETs as without it); thrown errors are unchanged and not mapped (D15; the README example handles them, T-004); generated files are untouched.

## Non-goals
- Mapping a thrown `ProoflineError` to an exit code (D15: the SDK does not; the README example catches it, T-004).
- Any change to polling, timeouts or `status` mapping.
- README and e2e (T-004).

## Acceptance criteria
- [x] **AC1**: Given a mock server, when `waitForReview(orgId, reviewId, { failOn: F })` is called with each F of `"serious"`, `""`, `7` and `null`, then each call MUST reject with a `TypeError` whose `message` is `"failOn must be WARNING or SERIOUS"`, and the mock server MUST have received 0 requests. *(verified by: `test("a wait refuses a failOn other than WARNING or SERIOUS before any request")`)*
- [x] **AC2**: Given the mock server answers every review GET with a COMPLETED PR review (`review()` in `tests/http.test.mjs`), when `waitForReview(orgId, reviewId)` and `waitForReview(orgId, reviewId, { failOn: undefined })` are called, then for both outcomes `Object.hasOwn(outcome, "failOn")` MUST be `false`. *(verified by: `test("a wait without failOn returns no failOn property")`)*
- [x] **AC3**: Given the mock server answers every review GET with a COMPLETED PR review carrying `open_items: { open_findings: 1, serious_findings: 1, accepted_risks: 0, not_assessed: [] }`, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.failOn` MUST `deepStrictEqual` `{ severity: "SERIOUS", verdict: "THRESHOLD_REACHED", exitCode: 3, reason: "the review has an open finding at or above the fail-on severity" }` and MUST `deepStrictEqual` `evaluateFailOn(outcome, "SERIOUS")`; the mock server MUST have received exactly 1 request, a `GET`, both after the wait and after that `evaluateFailOn` call. With `open_findings: 0, serious_findings: 0` the same call MUST give `verdict: "THRESHOLD_NOT_REACHED"`, `exitCode: 0`, and exactly 1 request. *(verified by: `test("fail-on measures a waited pull-request review by its open_items counts")`)*
- [x] **AC4**: Given the mock server answers with the `review-incomplete` case of `tests/fixtures/review-outcomes.json` with `open_items: { open_findings: 2, serious_findings: 2, accepted_risks: 0, not_assessed: [] }` added, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.status` MUST be `"INCOMPLETE"` and `outcome.failOn` MUST have `verdict: "NOT_COMPLETE"`, `exitCode: 2`. *(verified by: `test("fail-on reports a waited incomplete review as not complete")`)*
- [x] **AC5**: Given the mock server answers with a COMPLETED review of `kind: "COMMIT"` whose assessment holds one finding with `severity: "SERIOUS"`, `lifecycle_state: "NEW"`, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.failOn` MUST have `verdict: "THRESHOLD_REACHED"`, `exitCode: 3`. *(verified by: `test("fail-on measures a waited commit review by its unresolved findings")`)*
- [x] **AC6**: Given the `complete-environment-with-partial-code` case of `tests/fixtures/review-outcomes.json` with one finding `severity: "SERIOUS"`, `lifecycle_state: "NEW"`, `risk_domain: "logic"` added to its `code_assessment.findings` and `kind` set to `"COMMIT"`, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.status` MUST be `"COMPLETED"` and `outcome.failOn` MUST have `verdict: "THRESHOLD_REACHED"`, `exitCode: 3`. *(verified by: `test("fail-on counts a partial code assessment beside complete environments")`)*
- [x] **AC7**: Given any mock server, when `waitForReview(orgId, reviewId, { timeoutMs: 0, failOn: "WARNING" })` is called, then `outcome.status` MUST be `"TIMED_OUT"`, `outcome.review` MUST be `null`, `outcome.failOn` MUST have `verdict: "UNMEASURED"`, `exitCode: 4`, `reason: "no read of the review answered before timeoutMs, so fail-on could not be measured"`, and the mock server MUST have received 0 requests. *(verified by: `test("fail-on reports a wait that read nothing as unmeasured")`)*
- [x] **AC8**: Given the mock server answers every review GET with a PR review whose `status` is `"RUNNING"`, when the test calls `waitForReview(orgId, reviewId, { timeoutMs: 2_000, failOn: "SERIOUS" })`, then `outcome.status` MUST be `"TIMED_OUT"`, `outcome.review` MUST NOT be `null`, and `outcome.failOn` MUST `deepStrictEqual` `{ severity: "SERIOUS", verdict: "NOT_COMPLETE", exitCode: 2, reason: "the review had not finished when timeoutMs passed, so its findings are not its whole result" }` (D14). *(verified by: `test("fail-on reports a wait that timed out after a read as not complete")`)*
- [x] **AC9**: Existing behaviour MUST be unchanged: `evaluateFailOn` is added to the existing `import { … } from "../dist/index.js";` statement (Biome's import sorting rejects a second import from the same module), and in `git diff -U0 main -- tests/http.test.mjs` every removed (`-`) line MUST belong to that one import statement, whose only change is the added name `evaluateFailOn` (Biome may reflow it over several lines); `pnpm build && pnpm test` MUST be green as defined in `projects/README.md` ("Toolchain", "Known baseline failure on Windows"). *(verified by: those commands, output recorded in `## QA`)*
- [x] **AC10**: `pnpm lint` MUST exit 0, `node check-claims.mjs` MUST exit 0, `pnpm typecheck` MUST exit 0, and `pnpm generate && git diff --exit-code -- src/schema.d.ts src/operations.ts` MUST exit 0. *(verified by: those commands, output recorded in `## QA`)*

## Tests
### Unit
None new (T-001, T-002).

### Integration
In `tests/http.test.mjs`, using `server(t, handler)`, `json`, `review`, `assessment`, the fixtures file and the `calls` array, one `test(...)` per AC1 to AC8 with the names above. Each sets `{ timeout: 5_000 }`. AC1 to AC7 answer a terminal review on the first GET (or send none), so no poll interval elapses; AC8 relies on the wait's own deadline with the mock answering at once, and asserts no elapsed time.

### E2E
None in this task (T-004 runs the option from the packed package).

## Notes
- The overload's type effect (no `!` needed on `outcome.failOn` when `failOn` is passed) is proved by T-004/AC5's `tsc --strict` run of the README example.
- Implement by calling `evaluateFailOn` in one place before each `return` of `waitForReview` (for example, wrapping `outcome(...)`), so the TIMED_OUT paths are covered too.

## Dev notes

### What changed
- `src/index.ts`:
  - `WaitOptions.failOn?: FailOnSeverity` and `ReviewOutcome.failOn?: FailOnResult` are added.
  - `waitForReview` has the two overloads from the project README. With `failOn`, the return type is `Promise<ReviewOutcome & { failOn: FailOnResult }>`.
  - The public method checks `failOn` and then runs the unchanged wait loop, now the private `#wait`. When `failOn` was given, it sets `result.failOn = evaluateFailOn(result, failOn)` on whatever `#wait` returns: every TIMED_OUT path and every terminal outcome, in one place. Without `failOn`, the outcome has no own `failOn` property.
- `src/fail-on.ts`: new `checkFailOnSeverity` (an assertion function, exported from the module but not from the package), so the option and `evaluateFailOn` throw the same `TypeError`. `evaluateFailOn`'s behaviour is unchanged.
- `tests/http.test.mjs`:
  - `evaluateFailOn` is added to the existing `../dist/index.js` import, which Biome reflowed onto several lines. In `git diff -U0 main`, the one removed line is that import.
  - At the end of the file: two helpers (`reviewOutcomeCase`, `failOnFinding`, plus `failOnServer`) and the 8 tests, each with `{ timeout: 5_000 }`. No existing test changed.

### AC to test
| AC | Test |
|---|---|
| AC1 | `a wait refuses a failOn other than WARNING or SERIOUS before any request` |
| AC2 | `a wait without failOn returns no failOn property` |
| AC3 | `fail-on measures a waited pull-request review by its open_items counts` (call count checked after the wait and after the `evaluateFailOn` call) |
| AC4 | `fail-on reports a waited incomplete review as not complete` |
| AC5 | `fail-on measures a waited commit review by its unresolved findings` |
| AC6 | `fail-on counts a partial code assessment beside complete environments` |
| AC7 | `fail-on reports a wait that read nothing as unmeasured` |
| AC8 | `fail-on reports a wait that timed out after a read as not complete` (takes the real 2 s deadline; asserts no elapsed time) |
| AC9 | `git diff -U0 main -- tests/http.test.mjs` removes only the old one-line import; build and test are green |
| AC10 | lint, check-claims, typecheck and the generated-file diff all exit 0 |

Fails without the change: AC1 (the wait would resolve, not reject) and AC3 to AC8 (`outcome.failOn` would be `undefined`). AC2 is a guard against regression. It passes both before and after the change, because it asserts that the property is absent.

Self-check: the generate diff is clean; `pnpm lint`, `pnpm typecheck` and `node check-claims.mjs` exit 0; `pnpm build && pnpm test` ran 137 tests: 136 passed and 1 failed, the known Windows baseline (`spawnSync pnpm ENOENT`).

### Decisions made
1. **`failOn` is checked before `timeoutMs`.** With both invalid, the `failOn` `TypeError` wins, which follows the README's "validates it as step 1". Both checks run before any request.
2. **`failOn` is checked against `undefined` only.** AC1's `null` is "present", so it throws. `{ failOn: undefined }` means "not given", as AC2 requires.
3. **`WaitOptions.failOn` is typed `failOn?: FailOnSeverity`**, as the API section decides, not `| undefined`. Under `exactOptionalPropertyTypes`, TypeScript callers cannot write `{ failOn: undefined }`. JS callers can, and AC2 covers them.
4. **The wait loop moved unchanged into a private `#wait`**, and the public method wraps it. This replaces wrapping each of the four `return outcome(...)` sites. Polling, timeouts and status mapping are untouched.
5. **AC6's added code finding is a full `CustomerFinding`** (id, claim, impact, evidence_refs, ... as in the `shared finding vocabulary survives review decode` test) with the AC's severity, lifecycle_state and risk_domain. This keeps the body contract-conforming (D18).
6. **`outcome.failOn` is set on the object `#wait` returns.** The SDK built that object itself, so `evaluateFailOn` measures it without a `failOn` key. The SDK does not copy it.

### Questions for the human
None.

## Review

**Verdict: approve.** I reviewed and tested commit `91990cfb554ca8bd05768b2099c2bc3093a8dc72` on `project/fail-on-parity`. Its parent, 09366a1, is T-002.

Self-check at 91990cf (pnpm 12.19.0): `pnpm install --frozen-lockfile` 0; `pnpm generate` 0 and `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `pnpm build` 0; `pnpm test` ran 137 tests: 136 passed and 1 failed. The failure is the known Windows baseline (`generated v2 methods carry revisions from reads into conditional writes`, `spawnSync pnpm ENOENT`), so the run is green.

What I checked:
- **Overload and typing under `exactOptionalPropertyTypes`.** `tsconfig.json` has `strict` and `exactOptionalPropertyTypes` set. `dist/index.d.ts` emits both overloads and `failOn?:` on `ReviewOutcome` and `WaitOptions`. I type-checked a scratch file against `dist/index.d.ts` with `tsc --strict --exactOptionalPropertyTypes`, and it exited 0:
  - `{ failOn: "SERIOUS" }` and `{ timeoutMs, failOn: s }` with `s: FailOnSeverity` both give a non-optional `failOn: FailOnResult`.
  - A call with no options, or with a plain `WaitOptions` variable, gives an optional `failOn`; reading it as `FailOnResult` is a `@ts-expect-error` that holds.
  - `{ failOn: "serious" }` does not compile.
  - Code that builds a `ReviewOutcome` literal without `failOn` still compiles.

  Dev decision 3 means a TS caller cannot write `{ failOn: undefined }` under `exactOptionalPropertyTypes`. That matches the existing `timeoutMs?: number` and the decided API, so I accept it.
- **No extra request.** The public `waitForReview` checks `failOn`, awaits `#wait`, then runs `evaluateFailOn` on the returned object, which is pure. `#wait` is the old body moved unchanged (the diff touches only its signature line). AC3 asserts exactly 1 GET both after the wait and after `evaluateFailOn`. Thrown errors propagate unchanged and are not mapped (D15).
- **D14 timeouts.** All 3 `TIMED_OUT` returns and the terminal return go through the one wrapper. AC7 (`timeoutMs: 0`) gives `UNMEASURED` / 4 / NO_READ with 0 requests. AC8 (a running PR review, `timeoutMs: 2_000`) gives `TIMED_OUT` with `review` not null and the exact NOT_COMPLETE / 2 / TIMED_OUT_READ result, matching `show` at be3604a.
- **AC9 diff constraint.** `git diff -U0 main -- tests/http.test.mjs` removes one line, the old `import { ProoflineClient, ProoflineError, SecretToken } from "../dist/index.js";`. Its replacement adds only `evaluateFailOn`, reflowed over several lines. Every other change in that file is an addition at the end.
- **Fixtures.** In `complete-environment-with-partial-code`, the one environment assessment has `findings: []`. Its code record is `INCOMPLETE` with SHAs matching the review. So AC6 can pass only by counting the code finding.
- **Mutations.** I mutated a scratch copy of `dist/index.js` and ran the 8 new tests. Each mutation made exactly the expected test fail:
  - Assign `failOn = undefined` when the option is absent: AC2 fails.
  - Use an `"failOn" in options` check: AC2 fails.
  - Validate only after the wait: AC1 fails.
  - Treat `null` as absent: AC1 fails.
  - Re-read the review once more: AC3 fails.
  - Measure a timed-out read as completed: AC8 fails.
- **SDK rules.** The new names (`failOn`, `checkFailOnSeverity`, `#wait`, `reviewOutcomeCase`, `failOnFinding`, `failOnServer`) contain no `safe`, `passed` or `clean`. Mutations are untouched. Generated files are unchanged.

**The lead's question about AC2.** AC2's intent is D2's "an own property only when `failOn` was passed", which is a guard against a key leaking into outcomes. Code without the option trivially satisfies it, so failing without the change is not the right bar for this AC. The right bar is whether the test fails against a wrong implementation of the option, and it does: the mutations above that set `failOn` to `undefined`, or that test the key with `in`, both fail it. The `{ failOn: undefined }` call is what separates the `!== undefined` check from the `in` check. This is acceptable and not a finding.

Findings (none blocking):
1. **Minor, process: `src/fail-on.ts` changed outside `touches`.** The commit edits `src/fail-on.ts`, which is not in this task's `touches`. The change extracts `checkFailOnSeverity`, which the module exports but the package does not. It is behaviour-neutral: the T-001 and T-002 tests still pass, and the `TypeError` text has one source. The lead should know that `touches` was exceeded when planning parallel work.

History:
- Round 1 (91990cf): approve, 0 blocking, 1 minor process note.

## QA

Commit: `91990cfb554ca8bd05768b2099c2bc3093a8dc72` (working tree, task file only modified). pnpm 12.19.0.

Full suite: `pnpm install --frozen-lockfile` ok; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `pnpm build` 0; `pnpm test`: tests 137, pass 136, fail 1. The one failure is the known Windows baseline (`spawnSync pnpm ENOENT`). Green.

Each of AC1 to AC8 run alone with `node --test --test-name-pattern="^<exact name>$" tests/http.test.mjs`: all 8 printed `pass 1, fail 0`, and `grep -cF 'test("<name>"'` printed `1` for each. I read the test bodies against the ACs:
- AC1 rejects the 4 values with the exact TypeError and checks 0 calls.
- AC2 covers both calls and `Object.hasOwn` false.
- AC3 checks 1 GET after the wait and after `evaluateFailOn`, `deepEqual` to the literal and to `evaluateFailOn`, plus the 0/0 case.
- AC4 uses the `review-incomplete` fixture with counts and checks INCOMPLETE and NOT_COMPLETE / 2.
- AC5 uses a COMMIT review with a (SERIOUS, NEW) finding.
- AC6 uses the partial-code fixture with a pushed finding, checks COMPLETED, and the finding is only in the code record.
- AC7 uses `timeoutMs: 0` and checks null review, UNMEASURED / 4, the exact reason and 0 calls.
- AC8 uses a RUNNING review, a 2 s deadline, TIMED_OUT, a non-null review and the exact `deepEqual`.
- The AC3 zero-count case asserts verdict and exitCode only, as the AC states; it does not assert `reason` there, and the AC does not ask for it.

AC9: `git diff -U0 main -- tests/http.test.mjs | grep -E '^(-|@@)'` printed `--- a/tests/http.test.mjs`, `@@ -18 +18,6 @@` and the single removed line `-import { ProoflineClient, ProoflineError, SecretToken } from "../dist/index.js";`, then `@@ -3042 +3048,205 @@` as a pure addition (no removed line). The only removed line is that import, and the replacement adds only `evaluateFailOn`. Build and test are green as above.

AC10: `pnpm lint` 0; `node check-claims.mjs` 0; `pnpm typecheck` 0; `pnpm generate` then `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0.

E2E: none in T-003.

Edge probe (a throwaway script run against `dist/`): a mock answers a PR review with `open_items` COUNTS(1, 1), first RUNNING and then COMPLETED. `waitForReview(..., { timeoutMs: 30000, failOn: "SERIOUS" })` ended after 2 requests in about 5 s with status COMPLETED, and `failOn` was `{ severity: "SERIOUS", verdict: "THRESHOLD_REACHED", exitCode: 3, reason: "the review has an open finding at or above the fail-on severity" }`. The polling ends and `failOn` reflects the final read, not the RUNNING read.

QA-APPROVED: 91990cfb554ca8bd05768b2099c2bc3093a8dc72
