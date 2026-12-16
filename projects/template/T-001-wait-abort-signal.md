---
id: T-001
title: waitForReview accepts an AbortSignal
project: template
status: draft
depends_on: []
size: S
touches: [src/index.ts, src/transport.ts, tests/http.test.mjs]
description: Add WaitOptions.signal so a caller can stop a review wait at once, including during a sleep or an in-flight request.
---

## TLDR
`waitForReview(org, id, { signal })` rejects with `ProoflineError` type `urn:proofline:sdk:aborted` as soon as the signal aborts, whether it is sleeping between polls or waiting on a request.

## Objective
Today a wait can only end by reaching a terminal state or `timeoutMs`. Add an optional `signal: AbortSignal` to `WaitOptions` (decision D1 and D2 in the project README).

Constraints from the SDK rules: aborting MUST NOT send any request (no `stopReview`, which is a mutation); the new name contains none of `safe`, `passed` or `clean`.

## Non-goals
- Signals on any method other than `waitForReview`.
- Any change to the behaviour when no signal is given.

## Acceptance criteria
- [ ] **AC1**: Given the mock server answers every review GET with a non-terminal review, when the caller aborts the signal right after the mock server receives the first GET, then `waitForReview` MUST reject with a `ProoflineError` whose `status` is `0` and `type` is `"urn:proofline:sdk:aborted"`, and the mock server MUST have received exactly 1 request. *(verified by: `test("an aborted signal stops a review wait during its sleep without another request")`)*
- [ ] **AC2**: Given a signal that is already aborted, when `waitForReview` is called with it, then it MUST reject with the same `status` and `type` as AC1, and the mock server MUST receive 0 requests. *(verified by: `test("an already-aborted signal sends no request")`)*
- [ ] **AC3**: Given the mock server holds the first review GET open without answering, when the caller aborts while that request is in flight, then `waitForReview` MUST reject with the same `status` and `type` as AC1, and MUST NOT resolve with a `TIMED_OUT` outcome. *(verified by: `test("an aborted signal cancels an in-flight review read")`)*
- [ ] **AC4**: Given `options.signal` is present but not an `AbortSignal` (for example `{}`), when `waitForReview` is called, then it MUST throw a `TypeError` with message `"signal must be an AbortSignal"` before sending any request. *(verified by: `test("a wait refuses a signal that is not an AbortSignal")`)*
- [ ] **AC5**: Without a signal, behaviour MUST be unchanged: every existing test in `tests/http.test.mjs` passes, and `git diff --numstat main -- tests/http.test.mjs` reports 0 deleted lines. *(verified by: `pnpm build && pnpm test`, plus that `git diff` command)*

## Tests
### Unit
None. The behaviour lives in `waitForReview`, which needs the transport.

### Integration
In `tests/http.test.mjs`, using the existing `server(t, handler)` helper and `calls` array:
- AC1: the handler answers with a non-terminal review; abort once `calls.length === 1`; assert the rejection with `assert.rejects` and `calls.length === 1`.
- AC2: `AbortSignal.abort()`; assert the rejection and `calls.length === 0`.
- AC3: the handler never calls `response.end()`; abort once the request arrives; assert the rejection type.
- AC4: pass `{ signal: {} }`; assert the `TypeError` and `calls.length === 0`.
Each new test sets `{ timeout: 5_000 }` so a regression fails instead of hanging. None asserts on elapsed time.

### E2E
None in this task. T-002 covers the packed package.

## Notes
- `sleep` in `src/transport.ts` must become interruptible, for example by taking an optional signal. Checking the signal before each poll alone fails AC1, because the wait would sit out its 5 s sleep.
- `Transport.request` can combine the caller's signal with its timeout via `AbortSignal.any([...])` (Node ≥ 20.3; `engines` requires ≥ 22).

## Dev notes

## Review

## QA
