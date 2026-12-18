# Projects: planning and the agent team

This folder holds plans. A **project** is one folder (`projects/<slug>/`) containing a `README.md` (the plan overview) and one file per **task** (`T-NNN-<short-name>.md`). Plans are written and audited before any code is written, so development, review and QA need fewer rounds.

`projects/template/` is the reference example. Copy it to start a new project.

## Pipeline

```
pm drafts ──► spec-auditor audits ──► pm revises ──► human approves ──► dev ──► reviewer ──► qa ──► done
   ▲                  │                                                  ▲         │           │
   └──── findings ────┘                                                  └─ bounce ┴── bounce ─┘
```

The **lead** is the main Claude session. It spawns the agents (`.claude/agents/`), routes their messages, and is the only one that talks to the human. Agents never ask the human anything: product questions go pm → lead → human.

| Role | Writes | Never |
|---|---|---|
| pm | task and project files in `projects/` | edits `src/`, `tests/`, runs builds, marks ACs proved |
| spec-auditor | nothing (reports to the lead) | edits any file, approves |
| dev | `src/`, `tests/`, `README.md`, the task's `## Dev notes` | edits generated files, marks ACs proved, reviews its own work |
| reviewer | the task's `## Review` section | edits code, marks ACs proved |
| qa | the task's `## QA` section and AC checkboxes | edits code or tests |

## Task file format

```markdown
---
id: T-001                    # unique within the project; referenced as <project>/T-001
title: Short imperative title
project: template            # folder name
status: draft                # see Statuses
depends_on: []               # task ids that must be `done` first
size: S                      # S (< half a day) | M (about a day) | L (split it)
touches: [src/index.ts]      # files expected to change; used to spot parallel conflicts
description: One sentence, used in listings.
---

## TLDR
Two lines at most: what changes and why.

## Objective
The problem, the user-visible outcome, and the constraints (rules from "SDK rules" below that apply).

## Non-goals
What this task deliberately does not do.

## Acceptance criteria
- [ ] **AC1**: Given …, when …, then … *(verified by: <test name or command>)*

## Tests
### Unit
### Integration
### E2E

## Notes
Open questions (must be empty before `ready`), references to the contract or docs.

## Dev notes
## Review
## QA
```

### Rules for acceptance criteria

Every AC **must**:

1. **Be binary.** An observer can say pass or fail with no judgement call. No "appropriately", "gracefully", "fast", "clean", "where reasonable".
2. **Name concrete values.** Inputs, the exact error `type` string, status codes, field names and counts, not "an error" or "the right result".
3. **Name its verification.** The test (file plus `test("…")` name) or the exact command that proves it. An AC with no named verification cannot be `ready`.
4. **Be deterministic.** No dependence on real wall-clock timing, the real Proofline API, network or machine speed. Time-dependent behaviour is proved with the mock server and controlled delays.
5. **Be observable through the public surface.** It is proved through what `@proofline/sdk` exports or what it sends over HTTP, not through private functions.
6. **Use RFC 2119 force.** Use MUST or MUST NOT. A SHOULD is not an AC; move it to Notes.

The spec-auditor rejects any AC that breaks one of these rules.

### Test kinds in this repo

| Kind | Meaning here | Where |
|---|---|---|
| Unit | A pure function (no HTTP) exercised directly through the public export | `tests/*.test.mjs` |
| Integration | The client against the in-process mock HTTP server (`createServer` in `tests/http.test.mjs`) | `tests/*.test.mjs` |
| E2E | `npm pack`, install the tarball into a temp dir, import `@proofline/sdk` and drive the public API against a mock server, as `release.yml` does | a script run by qa; it is not committed unless the task says so |

Tests import from `../dist/index.js`, so `build` runs before `test`.

## Statuses

`draft` → `audited` → `ready` → `in-progress` → `in-review` → `in-qa` → `done`, plus `blocked` at any point (say why in Notes).

| Transition | Who |
|---|---|
| draft → audited | pm, after the spec-auditor's findings are resolved |
| audited → ready | the lead, only after the human approves the plan |
| ready → in-progress → in-review | dev |
| in-review → in-qa, or back to in-progress | reviewer |
| in-qa → done, or back to in-progress | qa |

## SDK rules (every plan and review checks these)

| Rule | Source |
|---|---|
| No `safe`, `passed` or `clean` in any property, method or function name in `src/` | `check-claims.mjs`, which fails CI |
| A pass, an empty result or `ALLOW` is never described as "no risk" or "safe" | Proofline docs (`/docs/ci/`, `/docs/sdks/`) |
| Mutations (POST and the like) get exactly one attempt | the contract ("clients make one attempt") and `Transport.request` |
| MCP calls choose no default organization and never retry | README, "MCP organization selection" |
| `RESOLVED`, `PENDING` and `NOT_VERIFIED` are never treated as proof of a fix | README and docs |
| Generated files (`src/schema.d.ts`, `src/operations.ts`) are never edited by hand | README; CI runs `pnpm generate && git diff --exit-code` |

## Toolchain

Use the package scripts. `package.json` pins `pnpm@12.19.0` in `packageManager`; `pnpm` must resolve to that version (`pnpm --version` prints `12.19.0`). The standalone Windows pnpm build cannot switch to 12.x, so on Windows run pnpm through Corepack (`corepack enable pnpm`, once per machine). If `pnpm --version` fails, stop and report it to the lead: do not work around it with `npx`.

**Known baseline failure on Windows.** On `main`, `pnpm test` reports 111 passing and 1 failing out of 112. The failing test, `generated v2 methods carry revisions from reads into conditional writes`, calls `execFileSync("pnpm", …)` without a shell, which cannot start the Windows `.cmd` shim (ENOENT). It passes on Linux CI. "Green" here means: that one test fails with `ENOENT` and every other test passes. Any other failure, or this test failing for another reason, is red.

```sh
pnpm install --frozen-lockfile
pnpm generate && git diff --exit-code
pnpm lint && pnpm typecheck && node check-claims.mjs
pnpm build && pnpm test
```

## Pull requests

A project ships as **one PR**, containing the code and these planning files. The lead opens it when every task is `done`. Per `AGENTS.md`, the PR body includes every user prompt from the session, in order, inside a hidden `<!-- User-submitted prompts: ... -->` comment (the human confirmed this on 2026-12-16).
