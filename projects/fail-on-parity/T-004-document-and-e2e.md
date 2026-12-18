---
id: T-004
title: Document fail-on and run it from the packed package
project: fail-on-parity
status: done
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

- [x] **AC1**: In `README.md`, the line `## Fail a CI job on open findings` MUST appear exactly once, the nearest preceding `## ` heading MUST be `## Errors and refusals`, and the next `## ` heading after it MUST be `## Coverage uploads`. In SECTION, the count of lines equal to `` ```typescript `` MUST be 1, and each of these texts MUST occur on exactly 1 line: `import { ProoflineClient, ProoflineError } from "@proofline/sdk";`, `waitForReview(`, `failOn: "SERIOUS"`, `process.exitCode = outcome.failOn.exitCode;`, `catch (error)`, `error instanceof ProoflineError`, `process.exitCode = 4;`. *(verified by: `grep -n '^## ' README.md` showing the three headings in that order, and `SECTION | grep -cF '<text>'` printing `1` for the fence line and each of the seven texts, output recorded in `## QA`)*
- [x] **AC2**: SECTION MUST contain each of these lines verbatim, once: *(verified by: `SECTION | grep -cxFf item-N.txt` printing `1` for each; see below)*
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
- [x] **AC3**: SECTION MUST NOT contain `safe`, `clean` or `passed`, case-insensitive, and the only line that contains `no risk` (case-insensitive) MUST be one that contains sentence 6. *(verified by: `SECTION | grep -icE 'safe|clean|passed'` prints `0`, and `SECTION | grep -ic 'no risk'` prints the same number as `SECTION | grep -cF 'It does not establish that the change has no risk.'`, which is `1`)*
- [x] **AC4**: SECTION MUST NOT contain the text `no open finding`. *(verified by: `SECTION | grep -cF 'no open finding'` prints `0`)*
- [x] **AC5**: Given the AC1 code block saved as `example.ts` in the E2E temp project (whose `package.json` has `"type": "module"`), with `declare const organizationId: string; declare const reviewId: string;` prepended, then `npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 --types node example.ts` MUST exit 0. *(verified by: E2E step 4, exit code recorded in `## QA`)*
- [x] **AC6**: Given the packed tarball installed in the E2E temp project and a local `node:http` mock server that answers every review GET with a COMPLETED `PULL_REQUEST` review (the `review()` shape of `tests/http.test.mjs`) carrying `open_items: { open_findings: 1, serious_findings: 1, accepted_risks: 0, not_assessed: [] }`, then a script that imports `ProoflineClient` and `evaluateFailOn` from `"@proofline/sdk"` and calls `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })` MUST print `THRESHOLD_REACHED 3 THRESHOLD_REACHED 3 1`: `outcome.failOn.verdict`, `outcome.failOn.exitCode`, then `evaluateFailOn(outcome, "SERIOUS")`'s `verdict` and `exitCode`, then the request count. With counts `0` and `0` it MUST print `THRESHOLD_NOT_REACHED 0 THRESHOLD_NOT_REACHED 0 1`. *(verified by: E2E step 5, output recorded in `## QA`)*
- [x] **AC7**: Given the AC5 `example.ts` compiled to JavaScript in the E2E temp project (same `tsc` flags without `--noEmit`, with `organizationId` and `reviewId` defined as constants and `PROOFLINE_BASE_URL` pointing at a mock server that answers every request with status `401` and body `{"type":"about:blank","title":"Unauthorized","status":401}`), when it runs with `PROOFLINE_TOKEN=plp_test`, then the process MUST exit with code `4`. *(verified by: E2E step 6, exit code recorded in `## QA`)*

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

### What changed
- `README.md` only. The section was revised after review round 1 (see below). `## Fail a CI job on open findings` goes between `## Errors and refusals` and `## Coverage uploads` (D13). The section holds:
  - an opening paragraph on `failOn`, the `FailOnResult` fields, and completeness deciding first;
  - the four verdict lines (items 1 to 4);
  - a paragraph with sentences 5, 6 and 12;
  - a paragraph with sentence 7 and sentence 8;
  - sentence 13 in its own paragraph, after 8;
  - the variance paragraph (sentence 9);
  - sentences 10 and 11;
  - the example code block, verbatim as the task shows it (not reflowed).
- No change in `src/` or `tests/`.

### Checks run before commit (dev; qa reruns the full e2e)
- AC1 (rerun after round 1): `grep -n '^## ' README.md` shows `## Errors and refusals` (39), `## Fail a CI job on open findings` (58), `## Coverage uploads` (94). In SECTION, the fence line count is 1, and each of the 7 code texts gives 1.
- AC2: I wrote items 1 to 13 with `printf '%s\n'` (LF only; no CR in any file). `grep -cxFf` for items 1 to 4 and `grep -cFf` for items 5 to 13 each print 1. Order after round 1: sentence 8 is on SECTION line 29 and sentence 13 on line 31. My first draft had both in one paragraph (the same line), which fails the "later line" check; I split them.
- AC3: `grep -icE 'safe|clean|passed'` prints 0. `grep -ic 'no risk'` prints 1, which equals the sentence-6 count of 1.
- AC4: `grep -cF 'no open finding'` prints 0.
- AC5: `npm pack` gave `proofline-sdk-12.19.1.tgz`. Fresh temp project: `npm init -y`, `npm pkg set type=module`, install the tarball with `typescript@5.9.3` and `@types/node@22.20.5`. I extracted the README block as `example.ts` with the two `declare const` lines. `npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 --types node example.ts` exit 0. No `!` is needed on `outcome.failOn`, so the T-003 overload holds from the package.
- AC7 (smoke test only): compiled with constants and ran against a mock that always answers 401. It printed `Proofline request failed: 401 Unauthorized` and the exit code was 4.
- AC6 not run by dev (qa's e2e).
- `pnpm lint` and `node check-claims.mjs` exit 0 (README only changed).

### Decisions made
1. **Text added beyond the required sentences, each resting on decisions already made:**
   - "Completeness decides first …" and the `INCOMPLETE`/`FAILED`/`STOPPED`/whole-repository line (D4, D10);
   - "Exit codes 2 and 4 are never a pass." (quoted from /docs/ci/);
   - "A completed pull-request review without those counts is UNMEASURED." (D8, the CLI's `(Some(_), None)`);
   - "A finding with a severity other than `NOTE`, `WARNING`, `SERIOUS` or `CRITICAL` reaches every threshold, and environment findings that cannot be read make the result UNMEASURED." (D6, D17).

   None uses "safe", "clean", "passed", "no risk" or "no open finding".
2. **The example code block is kept byte for byte as the task gives it**, with long lines and no reflow, per the coordinator's instruction. Every AC1 text is on one line.
3. **Sentence 13 has its own paragraph** directly after the paragraph that ends with sentence 8, so it is on a later line (AC2 order) and stays next to the rule it refines.

### Questions for the human
None.

### Round 1 fixes (reviewer's 3 minor notes)
1. **Parity claim narrowed.** The opening paragraph now says `failOn` measures "as `proofline review --fail-on` does". It adds one sentence on the difference: for a wait that timed out after reading the review, the SDK gives exit code 2 where `proofline ci review` exits 4 (D14).
2. **Scope made explicit.** The severity/unreadable-findings sentence now starts "For a review that is not of a pull request, …".
3. **Code block moved.** The example now comes directly after the opening paragraph. The verdict list follows it, introduced by "Each verdict has the CLI's exit code:" so the list does not dangle after the code. Sentence 11 ("the example catches it and exits 4") still refers to it.

I reran the checks after these fixes, against a freshly packed tarball for AC5:
- AC1: headings in order; fence count 1; each of the 7 code texts gives 1.
- AC2: all 13 items give 1, and sentence 13 (line 31) comes after sentence 8 (line 29).
- AC3: 0, and the "no risk" count equals the sentence-6 count (1 = 1).
- AC4: 0.
- AC5: `tsc --strict` exit 0.

### Round 2 fix
The parity sentence now reads "Unlike `proofline ci review --fail-on`, a wait that timed out after reading the review gives exit code 2 where `proofline ci review` exits 4." It no longer claims to be the only difference. D8 (exit 4 where the CLI exits 1) is deliberately left out of the README. AC3/AC4 greps rerun: AC3 0, "no risk" 1 = sentence 6 1; AC4 0. All 13 AC2 items still give 1.

## Review

**Verdict: approve.** I reviewed and tested commit `8300fc6d7830e49ed5774bc72d735fdecd05bb7c` on `project/fail-on-parity`. Its parent, 1fd0ece, is T-003. The diff touches only `README.md` and this task file.

Self-check at 8300fc6 (pnpm 12.19.0): `pnpm install --frozen-lockfile` 0; `pnpm generate` 0 and `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `pnpm build` 0; `pnpm test` ran 137 tests: 136 passed and 1 failed. The failure is the known Windows baseline (`generated v2 methods carry revisions from reads into conditional writes`, `spawnSync pnpm ENOENT`), so the run is green.

What I checked:
- **AC1 to AC4 greps.** I reran them myself; qa still records them.
  - AC1: the headings run `## Errors and refusals` (39), then `## Fail a CI job on open findings` (58), then `## Coverage uploads` (92). The fence line and each of the 7 code texts appear on exactly 1 line.
  - AC2: I wrote `item-1.txt` to `item-13.txt` with LF endings from a Node script. Items 1 to 4 each give 1 with `-cxFf`, and items 5 to 13 each give 1 with `-cFf`. Sentence 8 is on SECTION line 12 and sentence 13 on line 14.
  - AC3: `safe|clean|passed` gives 0; `no risk` gives 1, which is the line with sentence 6.
  - AC4: `no open finding` gives 0.
  - SECTION contains no CR.
- **Example correctness.** I extracted the README block with the AC5 declarations and pointed it at the built `dist/index.js`. `tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 --types node` exits 0. `outcome.failOn.verdict`, `.reason` and `.exitCode` type-check with no `!`, so the T-003 overload carries through. `new ProoflineClient()` with no arguments reads `PROOFLINE_TOKEN` and `PROOFLINE_BASE_URL` (`src/transport.ts`), which AC7 relies on. Anything that is not a `ProoflineError` is rethrown, which matches D15. The packed-tarball e2e (AC5 to AC7) is qa's to run.
- **Accuracy against T-001 to T-003 and the CLI at be3604a.**
  - Correct:
    - The four verdict and exit pairs.
    - Completeness first, with `INCOMPLETE`, `FAILED`, `STOPPED` and whole-repository reviews giving NOT_COMPLETE.
    - A timeout after a read gives 2, and a timeout with no read gives 4 (D14).
    - A PR review is measured by the selected `open_items` count, and a review without counts is UNMEASURED.
    - Other kinds count findings whose `lifecycle_state` is not `RESOLVED`, under the code-record rule.
    - A severity outside `NOTE`, `WARNING`, `SERIOUS` and `CRITICAL` reaches every threshold.
    - Unreadable environment findings give UNMEASURED (D17).
    - `evaluateFailOn` returns the same result, which T-003 AC3 asserts with `deepStrictEqual`.
    - Thrown errors are not mapped.
  - No other README section describes `waitForReview` or `ReviewOutcome`, so no other part of the README needed updating.
- **SDK rules wording.** No "safe", "clean" or "passed". "No risk" appears only in the negated disclaimer. "Exit codes 2 and 4 are never a pass" quotes /docs/ci/ and says nothing about risk. No excluded finding is called "not open": the code-record sentence says "counts nothing". `RESOLVED` is explicitly "not because it is fixed". The variance sentence says no more than sentence 9.

Findings (none blocking):
1. **Minor, dev's extra prose overstates CLI parity.** Line 60 says `failOn` "measures the review against that severity as the Proofline CLI's `--fail-on` does". That holds for `proofline review` but not for `proofline ci review`. The CLI's own CI command exits 4 for a wait that timed out after a read, where the SDK gives 2 (D14; /docs/ci/: "the command exits 4, where proofline review exits 2"). It also differs for malformed bodies, where the SDK gives 4 and the CLI exits 1 (D8). A CI author moving from `proofline ci review` reads this section's own heading and would expect 4. Both codes fail the job, so the practical impact is small. Suggested wording: "as `proofline review --fail-on` does". It is outside the AC2 sentences, so it needs no AC change.
2. **Minor, readability: scope of the line-71 sentence.** The second sentence on line 71 ("A finding with a severity other than … reaches every threshold, and environment findings that cannot be read make the result UNMEASURED") applies only to reviews that are not pull requests, but it sits after the pull-request text and does not say so. A PR author could read it as applying to their review. Suggested opening: "In those reviews, …".
3. **Minor, readability: the example comes last.** The example is the last element of a dense section. SDK users usually look for the code first. Moving the code block to directly after the opening paragraph keeps every AC true, since AC1 to AC4 do not constrain order within SECTION except 8 before 13.

History:
- Round 1 (8300fc6): approve, 0 blocking, 3 minor notes: one wording overclaim, two on readability.
- Round 2 (8e77487cf8ded9f806b6ebdabc2ad1064df6cdd5, confirm-only, based on `git diff 8300fc6 8e77487 -- README.md`): approve, 0 blocking. All 3 notes are resolved:
  - note 1: the opening now says "as `proofline review --fail-on` does" and names the `ci review` difference for a timeout after a read (2 against 4);
  - note 2: the severity and unreadable-findings sentence now opens "For a review that is not of a pull request";
  - note 3: the example now follows the opening paragraph.

  The added line "Each verdict has the CLI's exit code:" is accurate (the CLI's `main.rs` maps the verdicts to 0, 2, 3 and 4). No new claim says "safe", "clean", "passed" or "no risk", and none calls a finding "not open" or a `RESOLVED` finding fixed.

  One minor residual, not blocking: "differs from `proofline ci review --fail-on` in one case" holds for the outcomes a conforming server produces. For malformed counts or a null review, the SDK gives 4 where the CLI exits 1 (D8). That is not mentioned, and the wording is acceptable as it stands.

  AC1 to AC4 rerun at 8e77487:
  - the headings are at lines 39, 58 and 94, in order;
  - the fence line and the 7 code texts each appear on 1 line;
  - items 1 to 13 each match once;
  - sentence 8 is on SECTION line 29, before sentence 13 on line 31;
  - `safe|clean|passed` gives 0 and `no risk` gives 1 (sentence 6);
  - `no open finding` gives 0;
  - SECTION has no CR.

  `pnpm lint` and `node check-claims.mjs` exit 0. No change in `src/` or `tests/`. Status stays in-qa.

## QA

Commit: `532a275b12528c490301d94ce59493d6e41b1502` (HEAD; working tree, task file only modified). pnpm 12.19.0. Scripts and output are in the scratchpad `t4` directory, outside the repo.

Full suite: `pnpm install --frozen-lockfile` ok; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `pnpm build` 0; `pnpm test`: tests 137, pass 136, fail 1. The one failure is the known Windows baseline (`spawnSync pnpm ENOENT`). Green.

AC1: `grep -n '^## ' README.md` shows `39:## Errors and refusals`, `58:## Fail a CI job on open findings`, `94:## Coverage uploads`, in that order with no heading between. `grep -c '^## Fail a CI job on open findings$' README.md` printed `1`. SECTION (`sed -n '/^## Fail a CI job on open findings$/,/^## Coverage uploads$/p' README.md | sed '$d'`) has no CR. `SECTION | grep -cF` printed `1` for the `` ```typescript `` fence line and for each of the 7 texts (import line, `waitForReview(`, `failOn: "SERIOUS"`, `process.exitCode = outcome.failOn.exitCode;`, `catch (error)`, `error instanceof ProoflineError`, `process.exitCode = 4;`).

AC2: `item-1.txt` to `item-13.txt` written by a Node script with `\n` only (`grep -c $'\r'` found no CR). `grep -cxFf item-N.txt` printed `1` for items 1 to 4; `grep -cFf item-N.txt` printed `1` for items 5 to 13. Order: `grep -nFf item-8.txt` gives line 29 and `grep -nFf item-13.txt` gives line 31, so 13 is after 8.

AC3: `grep -icE 'safe|clean|passed'` printed `0`; `grep -ic 'no risk'` printed `1`; `grep -cF 'It does not establish that the change has no risk.'` printed `1`.

AC4: `grep -cF 'no open finding'` printed `0`.

E2E: `pnpm build`, then `npm pack --ignore-scripts --pack-destination <scratch>` gave `proofline-sdk-12.19.1.tgz`. In a fresh project: `npm init -y`, `npm pkg set type=module`, `npm install <tarball> typescript@5.9.3 @types/node@22.20.5` (0 vulnerabilities).

AC5: the README block (12 lines) saved as `example.ts` with the two `declare const` lines prepended. `npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 --types node example.ts` printed nothing and exited `0`.

AC6: `node ac6.mjs` (mock `node:http` on `127.0.0.1:0`, `ProoflineClient({ baseUrl, token: "plp_test" })`, `waitForReview(orgId, reviewId, { failOn: "SERIOUS" })`, then `evaluateFailOn(outcome, "SERIOUS")`) printed:
```
THRESHOLD_REACHED 3 THRESHOLD_REACHED 3 1
THRESHOLD_NOT_REACHED 0 THRESHOLD_NOT_REACHED 0 1
```

AC7: the two `declare const` lines were replaced by the two constants, then compiled with the same flags without `--noEmit` (exit 0, `example.js` emitted). The run was `node example.js` with `PROOFLINE_TOKEN=plp_test` and `PROOFLINE_BASE_URL` pointing at a mock that answers 401 with `{"type":"about:blank","title":"Unauthorized","status":401}`. Output: stderr `Proofline request failed: 401 Unauthorized`, `AC7 exit= 4 requests= 1`. (A first attempt used a synchronous spawn that blocked the mock server in the same process and gave a transport error; I reran with an asynchronous spawn, which is the valid run.)

Edge probe: the 401 is not retried (1 request). The example's thrown-error path exits 4 with the status and title printed, as D15 describes.

QA-APPROVED: 532a275b12528c490301d94ce59493d6e41b1502
