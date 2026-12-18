---
id: T-002
title: Document cancellation and prove it from the packed package
project: template
status: draft
depends_on: [T-001]
size: S
touches: [README.md]
description: README section with a cancellation example that type-checks against the packed package, plus an e2e run of that behaviour from the tarball.
---

## TLDR
Add a "Cancel a wait" section to `README.md`, and prove from the `npm pack` tarball that the example type-checks and that cancellation works as T-001 specifies.

## Objective
Users learn about `signal` from the README, so the example must be correct against what actually ships in the package, not only against `src/`.

Constraint from the SDK rules: the section MUST NOT describe a cancelled or finished wait as "safe" or "no risk".

## Non-goals
- Changing any code (that is T-001).
- Committing the e2e script. qa keeps it in the scratchpad.

## Acceptance criteria
`SECTION` below means the output of `sed -n '/^## Cancel a wait$/,/^## /p' README.md | sed '$d'` (the section without the next heading; the section is therefore never the last one in `README.md`).

- [ ] **AC1**: `README.md` MUST contain the line `## Cancel a wait` exactly once, followed later by another `## ` heading. In SECTION, the count of lines equal to `` ```typescript `` MUST be 1, and each of `new AbortController()`, `signal: controller.signal`, `waitForReview(`, `error instanceof ProoflineError` and `"urn:proofline:sdk:aborted"` MUST occur on at least 1 line. *(verified by: `grep -cx '## Cancel a wait' README.md` printing `1`, and `SECTION | grep -cF '<text>'` printing `1` for the fence line and a number of at least `1` for each of the five texts, output recorded in `## QA`)*
- [ ] **AC2**: Given that code block saved as `example.ts` in a temp project whose `package.json` has `"type": "module"` and where the packed tarball is installed, then `tsc --noEmit --strict --module nodenext --moduleResolution nodenext example.ts` MUST exit 0. Undeclared identifiers used only for illustration (`organizationId`, `reviewId`) are declared as `declare const … : string;` at the top of the file. *(verified by: the e2e step below, exit code recorded in `## QA`)*
- [ ] **AC3**: Given the packed tarball installed in a temp project and a local mock server that answers every review GET with a non-terminal review, when a script imports `ProoflineClient` from `"@proofline/sdk"` and aborts a wait after the first GET, then the script MUST observe a rejection with `type === "urn:proofline:sdk:aborted"`, and the mock server MUST have received exactly 1 request. *(verified by: the e2e step below, output recorded in `## QA`)*
- [ ] **AC4**: The new section MUST NOT contain the words "safe", "no risk" or "passed" (case-insensitive). *(verified by: `SECTION | grep -icE 'safe|no risk|passed'` prints `0`)*

## Tests
### Unit
None.

### Integration
None new; T-001's tests cover the behaviour.

### E2E
qa, in a scratch directory:
1. `npm pack --ignore-scripts --pack-destination <scratch>` from the repo at the reviewed commit.
2. `npm init -y`, then `npm pkg set type=module`, then `npm install <tarball> typescript@5.9.3` in a fresh temp project. (`npm init -y` writes `"type": "commonjs"`, under which a top-level `await` in `example.ts` fails with TS1309.)
3. AC2: save the README block as `example.ts` with the declarations, run `tsc` and record the exit code.
4. AC3: a `.mjs` script starts a `node:http` mock server on `127.0.0.1:0`, runs the wait with `baseUrl` pointing at it, aborts after the first request, and prints the error `type` and the request count.

## Notes
- The same packed-tarball pattern as `release.yml` ("Install the packed public entry point").

## Dev notes

## Review

## QA
