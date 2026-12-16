---
id: T-004
title: Document fail-on and run it from the packed package
project: fail-on-parity
status: ready
depends_on: [T-003]
size: S
touches: [README.md]
description: A README section for failing a CI job on open findings, with exact sentences, the verdict list and an example that exits 4 on a thrown ProoflineError, plus an e2e run from the npm pack tarball.
---

## TLDR
Add `## Fail a CI job on open findings` to `README.md` directly after `## Errors and refusals`, and prove from the packed tarball that its example type-checks and that `failOn` / `evaluateFailOn` give the CLI's verdicts.

## Objective
CI authors learn the feature from the README, so the example must type-check against what ships and the behaviour must hold end to end. Constraints from the SDK rules and decisions D6, D7, D12, D13, D15: the section MUST NOT describe `THRESHOLD_NOT_REACHED`, exit 0 or an empty result as safe, clean or passed, and MUST NOT claim the change carries no risk; the docs' negated disclaimer is allowed. It MUST NOT present a `RESOLVED` finding as fixed, and MUST NOT call an excluded finding "not open". On run-to-run variance it MUST say nothing stronger than sentence 9 of AC2 (Proofline's docs do not document it). It MUST state that the SDK does not map a thrown `ProoflineError`, and its example MUST catch one and exit 4 (D15).

The code block (dev may reflow it for Biome-style width, keeping every AC1 text on one line):

```typescript
import { ProoflineClient, ProoflineError } from "@proofline/sdk";

const client = new ProoflineClient();
try {
  const outcome = await client.waitForReview(organizationId, reviewId, { failOn: "SERIOUS" });
  console.log(`${outcome.failOn.verdict}: ${outcome.failOn.reason} (${outcome.reviewUrl})`);
  process.exitCode = outcome.failOn.exitCode;
} catch (error) {
  if (!(error instanceof ProoflineError)) throw error;
  console.error(`Proofline request failed: ${error.status} ${error.title ?? error.type}`);
  process.exitCode = 4;
}
```

## Non-goals
- Any change in `src/` or `tests/` (T-001 to T-003).
- Committing the e2e script; qa keeps it in the scratchpad.
- Documenting the merge gate.

## Acceptance criteria

`SECTION` below means the output of `sed -n '/^## Fail a CI job on open findings$/,/^## Coverage uploads$/p' README.md | sed '$d'` (the section without the next heading).

- [ ] **AC1**: In `README.md`, the line `## Fail a CI job on open findings` MUST appear exactly once, the nearest preceding `## ` heading MUST be `## Errors and refusals`, and the next `## ` heading after it MUST be `## Coverage uploads`. In SECTION, the count of lines equal to `` ```typescript `` MUST be 1, and each of these texts MUST occur on exactly 1 line: `import { ProoflineClient, ProoflineError } from "@proofline/sdk";`, `waitForReview(`, `failOn: "SERIOUS"`, `process.exitCode = outcome.failOn.exitCode;`, `catch (error)`, `error instanceof ProoflineError`, `process.exitCode = 4;`. *(verified by: `grep -n '^## ' README.md` showing the three headings in that order, and `SECTION | grep -cF '<text>'` printing `1` for the fence line and each of the seven texts, output recorded in `## QA`)*
- [ ] **AC2**: SECTION MUST contain each of these lines verbatim, once: *(verified by: `SECTION | grep -cxFf item-N.txt` printing `1` for each; see below)*
  1. `` - `THRESHOLD_NOT_REACHED`: exit code 0 ``
  2. `` - `NOT_COMPLETE`: exit code 2 ``
  3. `` - `THRESHOLD_REACHED`: exit code 3 ``
  4. `` - `UNMEASURED`: exit code 4 ``

  and each of these sentences, once, anywhere in a line: *(verified by: `SECTION | grep -cFf item-N.txt` printing `1` for each; see below)*
  5. `` `THRESHOLD_NOT_REACHED` reports only that the review completed and that no finding that fail-on counts reached the threshold. ``
  6. `It does not establish that the change has no risk.`
  7. `` A pull-request review is measured by the `open_items` counts the server reports, so a finding someone dismissed, accepted as a risk or marked fixed does not count, and an earlier finding of the pull request that is still open does. ``
  8. `` Any other review counts its environment findings whose `lifecycle_state` is not `RESOLVED`, and its code-only findings under the rule below; a `RESOLVED` finding is left out because the reviewer no longer reports it, not because it is fixed. ``
  9. `A review that is not of a pull request has no finding decisions and is measured by its own findings alone, so a borderline finding that one run reports and the next does not can change the result between runs.`
  10. `` `evaluateFailOn(outcome, severity)` gives the same result for an outcome you already hold. ``
  11. `` The SDK does not map a `ProoflineError` thrown by `waitForReview` to an exit code; the example catches it and exits 4. ``
  12. `A wait that times out after reading the review is NOT_COMPLETE (exit code 2); one that read nothing is UNMEASURED (exit code 4).`
  13. `` Code-only findings count only from a readable code record of the reviewed commits with no withheld finding; a record of other commits, one with a withheld finding, or one that cannot be read counts nothing, even when it lists findings. ``

  Verification of items 1 to 13: qa writes each item's text verbatim, without the surrounding backticks, as the only line of its own file (`item-1.txt` … `item-13.txt`) and runs `SECTION | grep -cxFf item-N.txt` for items 1 to 4 and `SECTION | grep -cFf item-N.txt` for items 5 to 13, so no item is passed through shell quoting. Each `item-N.txt` MUST have LF line endings (no CR), or `grep -F` would look for a trailing CR and miss the line.

  Order: in SECTION, sentence 13 MUST appear on a later line than sentence 8. *(verified by: the line number printed by `SECTION | grep -nFf item-13.txt` is greater than the one printed by `SECTION | grep -nFf item-8.txt`)*
- [ ] **AC3**: SECTION MUST NOT contain `safe`, `clean` or `passed`, case-insensitive, and the only line that contains `no risk` (case-insensitive) MUST be one that contains sentence 6. *(verified by: `SECTION | grep -icE 'safe|clean|passed'` prints `0`, and `SECTION | grep -ic 'no risk'` prints the same number as `SECTION | grep -cF 'It does not establish that the change has no risk.'`, which is `1`)*
- [ ] **AC4**: SECTION MUST NOT contain the text `no open finding`. *(verified by: `SECTION | grep -cF 'no open finding'` prints `0`)*
- [ ] **AC5**: Given the AC1 code block saved as `example.ts` in the E2E temp project (whose `package.json` has `"type": "module"`), with `declare const organizationId: string; declare const reviewId: string;` prepended, then `npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 --types node example.ts` MUST exit 0. *(verified by: E2E step 4, exit code recorded in `## QA`)*
- [ ] **AC6**: Given the packed tarball installed in the E2E temp project and a local `node:http` mock server that answers every review GET with a COMPLETED `PULL_REQUEST` review (the `review()` shape of `tests/http.test.mjs`) carrying `open_items: { open_findings: 1, serious_findings: 1, accepted_risks: 0, not_assessed: [] }`, then a script that imports `ProoflineClient` and `evaluateFailOn` from `"@proofline/sdk"` and calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })` MUST print `THRESHOLD_REACHED 3 THRESHOLD_REACHED 3 1`: `outcome.failOn.verdict`, `outcome.failOn.exitCode`, then `evaluateFailOn(outcome, "SERIOUS")`'s `verdict` and `exitCode`, then the request count. With counts `0` and `0` it MUST print `THRESHOLD_NOT_REACHED 0 THRESHOLD_NOT_REACHED 0 1`. *(verified by: E2E step 5, output recorded in `## QA`)*
- [ ] **AC7**: Given the AC5 `example.ts` compiled to JavaScript in the E2E temp project (same `tsc` flags without `--noEmit`, with `organizationId` and `reviewId` defined as constants and `PROOFLINE_BASE_URL` pointing at a mock server that answers every request with status `401` and body `{"type":"about:blank","title":"Unauthorized","status":401}`), when it runs with `PROOFLINE_TOKEN=plp_test`, then the process MUST exit with code `4`. *(verified by: E2E step 6, exit code recorded in `## QA`)*

## Tests
### Unit
None.

### Integration
None new (T-003).

### E2E
qa, in a scratch directory:
1. `pnpm build`, then `npm pack --ignore-scripts --pack-destination <scratch>` from the repo at the reviewed commit.
2. In a fresh temp project: `npm init -y`, then `npm pkg set type=module`, then `npm install <tarball> typescript@5.9.3 @types/node@22.20.5`. (`npm init -y` writes `"type": "commonjs"`, under which a top-level `await` fails with TS1309.)
3. AC2: write `item-1.txt` to `item-13.txt` with LF line endings (for example with `printf '%s\n'` from a script, not a Windows editor that saves CRLF), then run the AC2 greps and the order check.
4. AC5: save the README block as `example.ts` with the declarations, run the `tsc` command and record the exit code.
5. AC6: an `.mjs` script starts a mock server on `127.0.0.1:0`, constructs `ProoflineClient({ baseUrl, token: "plp_test" })`, runs the calls and prints the five values, for each of the two bodies.
6. AC7: replace the two `declare const` lines with `const organizationId = "00000000-0000-7000-8000-000000000001"; const reviewId = "00000000-0000-7000-8000-000000000002";`, compile with `tsc` (emitting `example.js`), start the 401 mock server, run `node example.js` with the two variables set, and record the exit code.

## Notes
- `ProoflineError.title` is `string | undefined` (getter in `src/transport.ts`), hence `error.title ?? error.type` in the example.
- The same packed-tarball pattern as `release.yml` and `projects/template/T-002-document-and-e2e.md`.
- Sentence 13 rests on T-002's code-record rule and /docs/cli/: "A record of other commits counts nothing, even when `review.code_assessment` lists findings."
- Sentence 7 rests on D5 and the `OpenItemsView.open_findings` description; sentence 9 rests on the CLI's `review_verdict` doc ("other reviews have no finding decisions") and the human's instruction to say nothing stronger about variance; sentence 12 on D14.
- The example's exit 4 for every `ProoflineError` is the human's choice (D15). It differs from the CLI for authentication and usage errors, which `proofline ci review` ends with exit 1; the section does not claim CLI parity for thrown errors.
- AC7's 401 is not retried: `Transport.request` in `src/transport.ts` retries only when `[429, 503].includes(response.status)`, so the run ends after one request.

## Dev notes

## Review

## QA
