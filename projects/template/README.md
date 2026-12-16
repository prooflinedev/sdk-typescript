---
id: template
title: "EXAMPLE: Cancel a review wait with an AbortSignal"
status: draft
owner: pm
description: Reference plan showing the format. Its subject (cancellation) is a real backlog idea, but it is not scheduled.
---

# EXAMPLE: Cancel a review wait with an AbortSignal

> This folder is the **reference example** for the planning format (see `projects/README.md`). Copy it to start a project. Its tasks are realistic but not scheduled: do not implement them.

## Goal

A CI job that is cancelled (a superseded run, Ctrl-C, a job timeout) can stop `waitForReview` immediately instead of leaving it polling for up to its 20-minute default.

## Evidence

- `WaitOptions` in `src/index.ts` has only `timeoutMs`, and `ClientOptions` in `src/transport.ts` has only `baseUrl`, `token` and `requestTimeoutMs`. Neither accepts an `AbortSignal`.
- `ProoflineClient.waitForReview` defaults to `20 * 60_000` ms and sleeps up to 60 s between polls (`sleep` in `src/transport.ts` cannot be interrupted).
- `Transport.request` creates its own `AbortSignal.timeout(...)` per request, so there is already one abort path that can be combined with a caller's signal.

## Non-goals

- Cancelling other methods (`iterExportPages`, generated operations). A later project, if wanted.
- Cancelling a review on the server: that is `stopReview`, a mutation. Aborting the wait MUST NOT send any request.
- Changing retry or polling intervals.

## Tasks

| id | title | size | depends_on | touches |
|---|---|---|---|---|
| T-001 | `waitForReview` accepts an `AbortSignal` | S | none | `src/index.ts`, `src/transport.ts`, `tests/http.test.mjs` |
| T-002 | Document cancellation and prove it from the packed package | S | T-001 | `README.md` |

Sequential: T-002 documents and end-to-end tests the behaviour T-001 creates.

## Decisions

| id | Decision | Alternatives rejected |
|---|---|---|
| D1 | An aborted wait **rejects** with `ProoflineError` (status `0`, type `urn:proofline:sdk:aborted`) | Resolve with a `TIMED_OUT` outcome (rejected: it conflates the caller's choice with the server being slow). Rethrow `signal.reason` (rejected: every other SDK failure is a typed `ProoflineError`). |
| D2 | The signal is a `WaitOptions` field, not a `ClientOptions` field | A client-wide signal (rejected: one client serves many waits, and the README promises that per-call options stay per call) |

## Open questions

None. (A plan cannot reach `ready` while this section lists any.)
