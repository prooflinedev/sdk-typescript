---
id: T-003
title: waitForReview accepts failOn, proved against the mock server
project: fail-on-parity
status: ready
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
- [ ] **AC1**: Given a mock server, when `waitForReview(orgId, reviewId, { failOn: F })` is called with each F of `"serious"`, `""`, `7` and `null`, then each call MUST reject with a `TypeError` whose `message` is `"failOn must be WARNING or SERIOUS"`, and the mock server MUST have received 0 requests. *(verified by: `test("a wait refuses a failOn other than WARNING or SERIOUS before any request")`)*
- [ ] **AC2**: Given the mock server answers every review GET with a COMPLETED PR review (`review()` in `tests/http.test.mjs`), when `waitForReview(orgId, reviewId)` and `waitForReview(orgId, reviewId, { failOn: undefined })` are called, then for both outcomes `Object.hasOwn(outcome, "failOn")` MUST be `false`. *(verified by: `test("a wait without failOn returns no failOn property")`)*
- [ ] **AC3**: Given the mock server answers every review GET with a COMPLETED PR review carrying `open_items: { open_findings: 1, serious_findings: 1, accepted_risks: 0, not_assessed: [] }`, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.failOn` MUST `deepStrictEqual` `{ severity: "SERIOUS", verdict: "THRESHOLD_REACHED", exitCode: 3, reason: "the review has an open finding at or above the fail-on severity" }` and MUST `deepStrictEqual` `evaluateFailOn(outcome, "SERIOUS")`; the mock server MUST have received exactly 1 request, a `GET`, both after the wait and after that `evaluateFailOn` call. With `open_findings: 0, serious_findings: 0` the same call MUST give `verdict: "THRESHOLD_NOT_REACHED"`, `exitCode: 0`, and exactly 1 request. *(verified by: `test("fail-on measures a waited pull-request review by its open_items counts")`)*
- [ ] **AC4**: Given the mock server answers with the `review-incomplete` case of `tests/fixtures/review-outcomes.json` with `open_items: { open_findings: 2, serious_findings: 2, accepted_risks: 0, not_assessed: [] }` added, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.status` MUST be `"INCOMPLETE"` and `outcome.failOn` MUST have `verdict: "NOT_COMPLETE"`, `exitCode: 2`. *(verified by: `test("fail-on reports a waited incomplete review as not complete")`)*
- [ ] **AC5**: Given the mock server answers with a COMPLETED review of `kind: "COMMIT"` whose assessment holds one finding with `severity: "SERIOUS"`, `lifecycle_state: "NEW"`, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.failOn` MUST have `verdict: "THRESHOLD_REACHED"`, `exitCode: 3`. *(verified by: `test("fail-on measures a waited commit review by its unresolved findings")`)*
- [ ] **AC6**: Given the `complete-environment-with-partial-code` case of `tests/fixtures/review-outcomes.json` with one finding `severity: "SERIOUS"`, `lifecycle_state: "NEW"`, `risk_domain: "logic"` added to its `code_assessment.findings` and `kind` set to `"COMMIT"`, when the test calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `outcome.status` MUST be `"COMPLETED"` and `outcome.failOn` MUST have `verdict: "THRESHOLD_REACHED"`, `exitCode: 3`. *(verified by: `test("fail-on counts a partial code assessment beside complete environments")`)*
- [ ] **AC7**: Given any mock server, when `waitForReview(orgId, reviewId, { timeoutMs: 0, failOn: "WARNING" })` is called, then `outcome.status` MUST be `"TIMED_OUT"`, `outcome.review` MUST be `null`, `outcome.failOn` MUST have `verdict: "UNMEASURED"`, `exitCode: 4`, `reason: "no read of the review answered before timeoutMs, so fail-on could not be measured"`, and the mock server MUST have received 0 requests. *(verified by: `test("fail-on reports a wait that read nothing as unmeasured")`)*
- [ ] **AC8**: Given the mock server answers every review GET with a PR review whose `status` is `"RUNNING"`, when the test calls `waitForReview(orgId, reviewId, { timeoutMs: 2_000, failOn: "SERIOUS" })`, then `outcome.status` MUST be `"TIMED_OUT"`, `outcome.review` MUST NOT be `null`, and `outcome.failOn` MUST `deepStrictEqual` `{ severity: "SERIOUS", verdict: "NOT_COMPLETE", exitCode: 2, reason: "the review had not finished when timeoutMs passed, so its findings are not its whole result" }` (D14). *(verified by: `test("fail-on reports a wait that timed out after a read as not complete")`)*
- [ ] **AC9**: Existing behaviour MUST be unchanged: `evaluateFailOn` is added to the existing `import { … } from "../dist/index.js";` statement (Biome's import sorting rejects a second import from the same module), and in `git diff -U0 main -- tests/http.test.mjs` every removed (`-`) line MUST belong to that one import statement, whose only change is the added name `evaluateFailOn` (Biome may reflow it over several lines); `pnpm build && pnpm test` MUST be green as defined in `projects/README.md` ("Toolchain", "Known baseline failure on Windows"). *(verified by: those commands, output recorded in `## QA`)*
- [ ] **AC10**: `pnpm lint` MUST exit 0, `node check-claims.mjs` MUST exit 0, `pnpm typecheck` MUST exit 0, and `pnpm generate && git diff --exit-code -- src/schema.d.ts src/operations.ts` MUST exit 0. *(verified by: those commands, output recorded in `## QA`)*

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

## Review

## QA
