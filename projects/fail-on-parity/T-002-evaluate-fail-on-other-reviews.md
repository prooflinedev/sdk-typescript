---
id: T-002
title: evaluateFailOn for reviews that are not pull requests
project: fail-on-parity
status: done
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
- [x] **AC1**: Given a COMMIT review whose single assessment holds exactly one finding (S, L) and which has no `code_assessment`, when `evaluateFailOn` is called with the threshold T, then `verdict` and `exitCode` MUST be: *(verified by: `test("fail-on counts unresolved findings of a review that is not a pull request")`)*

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
- [x] **AC2**: Given the review kinds `"DEPLOYMENT"`, `"PATCH"`, `"FILES"`, `"MERGE_GROUP"`, `"REVISION_SCAN"` (with no `audit_mode` property), `"FUTURE_KIND"` and `"pull_request"`, each otherwise identical to the first AC1 row and each also carrying COUNTS(0, 0) from T-001, when `evaluateFailOn` is called with `"SERIOUS"`, then each of the 7 verdicts MUST be `"THRESHOLD_REACHED"`. *(verified by: `test("fail-on uses unresolved findings for every kind but PULL_REQUEST")`)*
- [x] **AC3**: Given a COMMIT review whose assessment has `status: "INCOMPLETE"` and holds a finding (SERIOUS, NEW), wrapped in an outcome with status `"COMPLETED"`, when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be `"THRESHOLD_REACHED"`. *(verified by: `test("fail-on counts findings of every assessment of a completed non-pull-request review")`)*
- [x] **AC4**: Given a COMMIT review with one finding (SERIOUS, NEW) whose `validation` is `"DISMISSED"` and `latest_validation` is `{ validation: "DISMISSED", recorded_at: "2026-12-01T00:00:00Z", source: "UI" }`, and with `open_items: { open_findings: 0, serious_findings: 0, accepted_risks: 1, not_assessed: [] }`, when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be `"THRESHOLD_REACHED"`; and given a COMMIT review with no findings and COUNTS(5, 5), then the verdict with `"SERIOUS"` MUST be `"THRESHOLD_NOT_REACHED"`. *(verified by: `test("fail-on ignores finding decisions and open_items on a review that is not a pull request")`)*
- [x] **AC5**: Given a COMMIT review (review head and base as given below) with one `COMPLETED` assessment that has no findings, and a code record (H, B, X) holding one finding (SERIOUS, NEW) plus the extra finding given, when `evaluateFailOn` is called with `"SERIOUS"`, then the verdict MUST be: *(verified by: `test("fail-on counts code findings only from a decodable code record of the reviewed commits")`)*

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
- [x] **AC6**: Given a COMMIT review in which one assessment's `findings` is `null`; or `{}`; or an array containing `null`; or an array containing a finding whose `severity` is `7`; or one whose `severity` property is removed; or one whose `lifecycle_state` property is removed, when `evaluateFailOn` is called with `"WARNING"`, then each of the 6 results MUST be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = UNREADABLE (T-001). Precedence (D17): given a COMMIT review with two assessments, the first with `findings: null` and the second holding a finding (SERIOUS, NEW), plus the first AC5 row's code record holding a finding (SERIOUS, NEW), when `evaluateFailOn` is called with `"SERIOUS"`, then the result MUST also be `verdict: "UNMEASURED"`, `exitCode: 4`, `reason` = UNREADABLE. *(verified by: `test("fail-on reports unreadable environment findings as unmeasured")`)*
- [x] **AC7**: Each of the 11 test names listed in T-001's ACs and the 6 test names listed in this task's ACs MUST appear exactly once in `tests/fail-on.test.mjs`, and `pnpm build && pnpm test` MUST be green as defined in `projects/README.md` ("Toolchain", "Known baseline failure on Windows"); `pnpm lint` MUST exit 0; `node check-claims.mjs` MUST exit 0. *(verified by: `grep -cF` for each of the 17 names printing `1`, plus those commands, output recorded in `## QA`)*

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

### What changed
- `src/fail-on.ts`: step 8 replaces T-001's placeholder. It covers environment findings (every assessment whatever its status; unreadable gives `UNMEASURED` / 4 / UNREADABLE and wins, D17), code findings (a decodable record of the reviewed commits with no withheld finding, otherwise ignored and never unreadable), and the CLI's `reached_by` ranking (`NOTE`/`WARNING` < `SERIOUS`/`CRITICAL`, unknown strings reach every threshold). A finding counts only when its `lifecycle_state` is not exactly `RESOLVED`. `validation`, `latest_validation` and `open_items` are not read. The doc comment says leaving out a `RESOLVED` finding means only that the reviewer no longer reports it.
- Reviewer note 2 on T-001 is applied. The placeholder and its wrong UNREADABLE reason are gone. UNREADABLE is now returned only for a missing review (T-001 AC6) and for unreadable environment findings.
- `tests/fail-on.test.mjs`: the 6 tests named in AC1 to AC6. Their inputs are in T-001's shared `cases` array with the prefix `"T-002 AC<n> "` (reviewer note 1), so T-001's `run("AC4 ")` etc. slices are unchanged. T-001's AC11 test now also loops over the 43 new inputs (81 in total). Its `cases.length >= 38` guard still holds and I did not edit it. No other T-001 test or AC changed.
- Slice sizes asserted: AC1 15 (13 rows plus 2 empty-findings), AC2 7, AC3 1, AC4 2, AC5 11 (10 rows plus the no-assessments case), AC6 7 (6 plus precedence).

### AC to test
| AC | Test |
|---|---|
| AC1 | `fail-on counts unresolved findings of a review that is not a pull request` |
| AC2 | `fail-on uses unresolved findings for every kind but PULL_REQUEST` |
| AC3 | `fail-on counts findings of every assessment of a completed non-pull-request review` |
| AC4 | `fail-on ignores finding decisions and open_items on a review that is not a pull request` |
| AC5 | `fail-on counts code findings only from a decodable code record of the reviewed commits` |
| AC6 | `fail-on reports unreadable environment findings as unmeasured` |
| AC7 | each of the 17 names appears exactly once (`grep -o 'test("…"' \| sort \| uniq -c` gives 17 names, each with count 1); lint, check-claims, build and test are green |

Rows with an exit code also assert `reason` (THRESHOLD_REACHED, THRESHOLD_NOT_REACHED or UNREADABLE, per the task's rule). Rows where the AC gives only a verdict (AC2 to AC4) assert the verdict only.

Fails without the change: against T-001's placeholder (`UNMEASURED` for every non-PR kind), the AC1 to AC5 tests fail because every row expects exit 0 or 3. The AC6 test would still pass against that placeholder, because it expects the same `UNMEASURED` / UNREADABLE result. It does fail against an implementation that skips unreadable findings or lets a reaching finding win (D17), which is the regression it guards.

Self-check: `pnpm generate` plus the diff of the generated files is clean; `pnpm lint`, `pnpm typecheck` and `node check-claims.mjs` exit 0; `pnpm build && pnpm test` ran 129 tests, 128 passed and 1 failed, the known Windows baseline (`spawnSync pnpm ENOENT`). `git diff --numstat main -- tests/http.test.mjs` prints nothing.

### Decisions made
1. **SHA comparison is ASCII case-insensitive.** It lowercases only `A` to `Z`, matching the CLI's `eq_ignore_ascii_case` (confirmed in `src/outcome.rs` at be3604a). `String.prototype.toLowerCase` would also fold non-ASCII letters.
2. **A `review.assessments` that is not an array, or an assessment entry that is not an object, gives `UNMEASURED` / 4 / UNREADABLE.** The task's rule does not name these cases. In the CLI, `assessments: Vec<Assessment>` fails decode there and exits 1, so this extends D8 in the same way as an unreadable `findings`.
3. **The code record's helper does not reuse the private `codeAssessment` in `src/index.ts`.** I wrote a separate matcher in `src/fail-on.ts`, so `waitForReview`'s gap reporting stays untouched (the task allows either).
4. **A review head or base that is not a string (absent, `null` or any other type) skips that comparison**, as the task's rule says. Where the review's value is a non-string non-null, the CLI would fail decode and exit 1; the SDK follows the task text.
5. **Severity ranks are looked up with `Object.hasOwn`**, so inherited names such as `"constructor"` or `"toString"` are unknown severities and reach every threshold, as in the CLI.

### Questions for the human
None.

## Review

**Verdict: approve.** I reviewed and tested commit `c15a46e40a646b62f06fb8f84807f90cddb78639` on `project/fail-on-parity`. Its parent, 65fa516, is T-001.

Self-check at c15a46e (pnpm 12.19.0): `pnpm install --frozen-lockfile` 0; `pnpm generate` 0 and `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `git diff --numstat main -- tests/http.test.mjs` printed nothing; `pnpm build` 0; `pnpm test` ran 129 tests: 128 passed and 1 failed. The failure is the known Windows baseline (`generated v2 methods carry revisions from reads into conditional writes`, `spawnSync pnpm ENOENT`), so the run is green. AC7: each of the 17 test names appears exactly once in `tests/fail-on.test.mjs`.

What I checked:
- **CLI parity at be3604a** (fetched raw from `src/outcome.rs`, `src/model.rs` and `src/severity.rs`).
  - `findings_reach`: any environment finding of any assessment, or any finding of `code_assessment(review)`, that is `!resolved && reached_by` reaches the threshold. The SDK builds environment plus code findings and runs the same predicate.
  - `resolved` is an exact comparison with `"RESOLVED"`. The SDK compares exactly as well.
  - `code_assessment` goes through `CodeAssessmentRead::recorded`. That requires the untagged typed decode (a `CodeAssessmentStatus` enum of exactly `PENDING`, `RUNNING`, `COMPLETED`, `INCOMPLETE`, `EXCLUDED`) and non-empty SHAs. It then requires `same()`, which skips the check when the review's SHA is `None` and otherwise uses `eq_ignore_ascii_case`, and no finding whose `risk_domain` is the withheld marker. The SDK's `codeFindings` and `sameCommit` match this, including ASCII-only case folding (dev decision 1).
  - `reached_by` is `parse(severity).is_none_or(|known| known >= self)`. The SDK's `reaches` matches, and `Object.hasOwn` stops `"constructor"` and similar names from ranking (dev decision 5).
  - `validation`, `latest_validation` and `open_items` are not read on this path.
  - The places the SDK measures where the CLI exits 1 or ignores the record are D8, D17 and D18.
- **Dev decisions 2 to 4.** A non-array `assessments` or a non-object assessment gives UNREADABLE. That extends D8 consistently: the CLI's `Vec<Assessment>` decode fails and it exits 1. A non-string review SHA skips the comparison, as the task's rule says. A separate matcher leaves `waitForReview`'s `codeAssessment` untouched, which the task allows. I accept all three.
- **SDK rules.** The new names (`reaches`, `isCountedFinding`, `environmentFindings`, `codeFindings`, `sameCommit`, `RANKS`, `CODE_STATUSES`, `WITHHELD_MARKER`, `CountedFinding`) contain no `safe`, `passed` or `clean`. The doc comment says leaving out `RESOLVED` means only that "the reviewer no longer reports them", so it is not presented as proof of a fix. The function sends no request. Generated files are unchanged.
- **Tests and mutations.** I mutated a copy of the built `dist/fail-on.js` in a scratch directory; the repo was not edited. Each of these mutations made exactly the test that guards it fail:
  - Skip non-array environment `findings`: AC6 fails.
  - Skip an unreadable finding entry: AC6 fails.
  - Let a reaching code finding win over unreadable environment findings: AC6 fails.
  - Ignore the withheld marker: AC5 fails.
  - Compare SHAs case-sensitively: AC5 fails.
  - Drop the code status check: AC5 fails.
  - Allow an empty record head: AC5 fails.
  - Drop code findings: AC5 fails.
  - Fold `RESOLVED` case-insensitively: AC1 fails.
  - Rank unknown severities below the threshold: AC1 fails.
  - Restore T-001's placeholder: AC1 to AC5 fail (5 tests).

  Every row that carries an exit code also asserts `reason`. AC2 to AC4 assert the verdict only, as their ACs say.
- **The lead's question about AC6.** AC6's test passes against T-001's placeholder because the placeholder returned exactly what AC6 requires for those inputs: `UNMEASURED` / 4 / UNREADABLE. Asserting the reason cannot tell the two apart, because they share the same reason. Nothing an AC6 assertion could check separates them, since on those 7 inputs the placeholder is not a wrong implementation. The mistakes AC6 is meant to catch are lenient decoding and D17 precedence, and the mutations above show the AC6 test fails on each of them. The placeholder is caught by the AC1 to AC5 tests, so the suite cannot pass with it. This is not a finding, and no change is needed.
- **T-001 review notes.** Note 1 is applied: T-002's cases are labelled `"T-002 AC<n> "`, and T-001's slices still assert 6, 3, 1, 4, 6, 2 and 16 and pass. The only T-001 line the diff touches is a comment, and AC11 now covers 81 inputs. Note 2 is applied: the placeholder is gone, and UNREADABLE is returned only for a missing review and for unreadable environment findings.

Findings (none blocking):
1. **Minor, documentation only: D18 misses one divergence.** The CLI's `CodeAssessment` also decodes `incompleteness_kind: Option<String>`. A record whose `incompleteness_kind` is neither a string nor null fails that decode, so the CLI ignores the record, while `codeFindings` counts its findings. D18 does not list this case. The contract types the field as a nullable string, so a conforming server never sends it. The fix is one line in D18 or the T-002 Notes if the pm wants the list complete; no code change.

History:
- Round 1 (c15a46e): approve, 0 blocking, 1 minor documentation note. Both T-001 review notes are applied.

## QA

Commit: `c15a46e40a646b62f06fb8f84807f90cddb78639` (working tree, task file only modified). pnpm 12.19.0.

Full suite: `pnpm install --frozen-lockfile` ok; `pnpm lint` 0; `pnpm typecheck` 0; `node check-claims.mjs` 0; `pnpm build` 0; `pnpm test`: tests 129, pass 128, fail 1. The one failure is the known Windows baseline (`spawnSync pnpm ENOENT`). Green.

Each AC run alone with `node --test --test-name-pattern="^<exact name>$" tests/fail-on.test.mjs`: all 17 tests printed `pass 1, fail 0`. `grep -cF 'test("<name>"'` printed `1` for each of the 17 names, and the file holds exactly 17 `test(` lines (AC7).

I read the test inputs against each AC:
- AC1: 13 table rows plus 2 empty-findings rows (slice 15). Each asserts verdict, exitCode and reason; the rows match the table, including `""`, `serious`, FUTURE, `resolved` and CRITICAL.
- AC2: 7 kinds, each with COUNTS(0, 0), asserting the verdict.
- AC3: INCOMPLETE assessment in a COMPLETED outcome.
- AC4: DISMISSED finding with `open_items` accepted_risks 1, and no findings with COUNTS(5, 5).
- AC5: all 10 table rows plus the `assessments: []` case (slice 11). Each asserts exitCode 3 or 0 and the reason.
- AC6: the 6 unreadable inputs and the precedence row (slice 7), each asserting UNMEASURED / 4 / UNREADABLE.
- The T-001 slices (6, 3, 1, 4, 6, 2, 16) still pass, and AC11 loops over all the cases.

AC7 also needs the lint and claims commands: `pnpm lint` 0, `node check-claims.mjs` 0. `pnpm generate` then `git diff --exit-code -- src/schema.d.ts src/operations.ts` 0; `git diff --numstat main -- tests/http.test.mjs` printed nothing.

E2E: none in T-002.

Edge probe: `evaluateFailOn` on a COMPLETED COMMIT review with one (SERIOUS, NEW) finding and severity `"NOTE"` or `"CRITICAL"` throws `TypeError: failOn must be WARNING or SERIOUS`. The severity check runs before the kind is read, so non-PR reviews behave as in T-001 here. No gap. The reviewer's D18 note (`incompleteness_kind` of a wrong type) is documentation only.

QA-APPROVED: c15a46e40a646b62f06fb8f84807f90cddb78639
