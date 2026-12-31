import assert from "node:assert/strict";
import { test } from "node:test";

import { renderReviewMarkdown } from "../dist/index.js";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const REVIEW_ID = "11111111-1111-4111-8111-111111111111";

function finding(overrides = {}) {
  return {
    id: "finding-1",
    severity: "WARNING",
    risk_domain: "iam_permissions",
    claim: "The deploy role can read every bucket.",
    impact: "A leaked key reaches every object.",
    symbols: [],
    lifecycle_state: "NEW",
    evidence_refs: [],
    comment_reactions: [],
    rule_refs: [],
    finding_fingerprint: null,
    ...overrides,
  };
}

function environment(id, name, findings) {
  return {
    id,
    environment_display_name: name,
    status: "COMPLETED",
    domains: [],
    findings,
    checks: [],
  };
}

function review(overrides = {}) {
  return {
    id: REVIEW_ID,
    kind: "PULL_REQUEST",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    repository_full_name: "acme/web",
    pull_request_number: 128,
    assessment_count: 1,
    finding_count: 1,
    code_assessment: null,
    assessments: [environment("env-1", "Staging", [finding()])],
    incomplete_causes: [],
    ...overrides,
  };
}

function verified(path, start, end) {
  return {
    kind: "repository_file",
    provenance_status: "VERIFIED_REPOSITORY_READ",
    commit_sha: HEAD,
    repository_path: path,
    start_line: start,
    end_line: end,
  };
}

test("renders the status, what the review covers and its findings by severity", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Staging", [
          finding({
            id: "critical",
            severity: "CRITICAL",
            claim: "Write access is open.",
          }),
          finding({
            id: "note",
            severity: "NOTE",
            claim: "The retry budget is generous.",
          }),
        ]),
      ],
      code_assessment: {
        id: "code-1",
        status: "COMPLETED",
        head_commit_sha: HEAD,
        base_commit_sha: HEAD,
        findings: [
          finding({
            id: "warning",
            severity: "WARNING",
            claim: "The handler ignores a failed write.",
            evidence_refs: [verified("src/handler.ts", 12, 14)],
          }),
        ],
      },
    }),
  );

  assert.ok(markdown.startsWith("### Proofline review: COMPLETED\n"));
  assert.match(
    markdown,
    /`acme\/web` #128 pull request · 3 findings \(1 CRITICAL, 1 WARNING, 1 NOTE\)/,
  );
  assert.match(markdown, /#### CRITICAL\n\n- Write access is open\./);
  assert.match(
    markdown,
    /#### WARNING\n\n- The handler ignores a failed write\. — `src\/handler\.ts:12-14` \(code\)/,
  );
  assert.match(markdown, /#### NOTE\n\n- The retry budget is generous\./);
  assert.ok(
    markdown.indexOf("#### CRITICAL") < markdown.indexOf("#### WARNING"),
    "the most severe section comes first",
  );
  assert.ok(
    markdown.indexOf("#### WARNING") < markdown.indexOf("#### NOTE"),
    "the least severe section comes last",
  );
  assert.match(
    markdown,
    /_Rendered from review `11111111-1111-4111-8111-111111111111`/,
  );
});

test("keeps reviewer output and environment names as text", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Prod <b>*eu*</b>", [
          finding({
            claim:
              "Delete <img src=x onerror=alert(1)> for @platform, see [docs](https://evil.example) and `rm -rf` #now | now",
          }),
        ]),
      ],
    }),
  );

  assert.doesNotMatch(markdown, /<img/);
  assert.doesNotMatch(markdown, /<b>/);
  assert.doesNotMatch(markdown, /\]\(https:\/\/evil\.example/);
  assert.doesNotMatch(markdown, /@platform/);
  assert.match(markdown, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(markdown, /&#64;platform/);
  assert.match(markdown, /\\\[docs\\\]\(https&#58;\/\/evil\.example\)/);
  assert.match(markdown, /Prod &lt;b&gt;\\\*eu\\\*&lt;\/b&gt;/);
  assert.match(markdown, /\\`rm -rf\\`/);
  assert.match(markdown, /\\#now \\\| now/);
});

test("prints a location only for a verified repository read at the review's head", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Staging", [
          finding({
            id: "head",
            claim: "At the head.",
            evidence_refs: [verified("infra/iam.tf", 40, null)],
          }),
          finding({
            id: "other-commit",
            claim: "At another commit.",
            evidence_refs: [
              { ...verified("infra/old.tf", 8, 9), commit_sha: "f".repeat(40) },
            ],
          }),
          finding({
            id: "unverified",
            claim: "Without provenance.",
            evidence_refs: [
              {
                ...verified("infra/guess.tf", 3, 3),
                provenance_status: "UNVERIFIED",
              },
            ],
          }),
          finding({
            id: "companion",
            claim: "In a companion repository.",
            evidence_refs: [
              {
                ...verified("infra/other.tf", 3, 3),
                kind: "companion_repository_file",
                companion_repository: "acme/infra",
              },
            ],
          }),
        ]),
      ],
    }),
  );

  assert.match(markdown, /At the head\. — `infra\/iam\.tf:40` in Staging/);
  assert.match(markdown, /At another commit\. — Staging/);
  assert.match(markdown, /Without provenance\. — Staging/);
  assert.match(markdown, /In a companion repository\. — Staging/);
});

test("shows one bullet per fingerprint with every place it was recorded", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Production", [
          finding({
            id: "env",
            finding_fingerprint: "iam-wide",
            evidence_refs: [verified("infra/iam.tf", 40, 42)],
          }),
        ]),
      ],
      code_assessment: {
        id: "code-1",
        status: "COMPLETED",
        head_commit_sha: HEAD,
        base_commit_sha: HEAD,
        findings: [
          finding({
            id: "code",
            finding_fingerprint: "iam-wide",
            evidence_refs: [verified("infra/iam.tf", 40, 42)],
          }),
        ],
      },
    }),
  );

  assert.match(markdown, /1 finding \(1 WARNING\)/);
  assert.equal(
    markdown.split("The deploy role can read every bucket.").length - 1,
    1,
    "the claim is printed once",
  );
  assert.match(
    markdown,
    /— `infra\/iam\.tf:40-42` \(code\), `infra\/iam\.tf:40-42` in Production/,
  );
});

test("names the evidence gaps that keep a result from being complete", () => {
  const markdown = renderReviewMarkdown(
    review({
      status: "INCOMPLETE",
      incomplete_causes: ["EVIDENCE_UNAVAILABLE", "UNKNOWN"],
      code_assessment: {
        id: "code-1",
        status: "INCOMPLETE",
        head_commit_sha: HEAD,
        base_commit_sha: HEAD,
        findings: [],
        incompleteness_kind: "HYPOTHESES_UNRESOLVED",
        reason_codes: ["GITHUB_REFUSED", "GITHUB_REFUSED"],
      },
      assessments: [
        {
          ...environment("env-1", "Staging", []),
          status: "INCOMPLETE",
          reason_codes: ["CHANGED_LINES_UNREAD"],
          release_evidence_gap: "DEPLOYMENT_WINDOW_MISSING",
        },
      ],
    }),
  );

  assert.match(
    markdown,
    /\*\*Evidence gaps:\*\* `EVIDENCE_UNAVAILABLE`, `UNKNOWN`, `HYPOTHESES_UNRESOLVED`, `GITHUB_REFUSED`, `CHANGED_LINES_UNREAD`, `DEPLOYMENT_WINDOW_MISSING`\./,
  );
  assert.match(markdown, /No findings recorded\./);
});

test("marks a finding that is resolved everywhere it was recorded", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Staging", [
          finding({ id: "resolved", lifecycle_state: "RESOLVED" }),
        ]),
      ],
    }),
  );

  assert.match(markdown, /— Staging \(RESOLVED\)/);
});

test("lists a severity it does not know after the ones it does", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Staging", [
          finding({
            id: "future",
            severity: "BLOCKER",
            claim: "From a newer server.",
          }),
          finding({ id: "known", severity: "NOTE", claim: "Known severity." }),
        ]),
      ],
    }),
  );

  assert.match(markdown, /2 findings \(1 NOTE, 1 BLOCKER\)/);
  assert.ok(
    markdown.indexOf("#### NOTE") < markdown.indexOf("#### BLOCKER"),
    "an unknown severity prints last",
  );
});

test("stops at maxFindings and says how many it left out", () => {
  const findings = ["one", "two", "three"].map((id) =>
    finding({ id, claim: `Claim ${id}.` }),
  );
  const markdown = renderReviewMarkdown(
    review({ assessments: [environment("env-1", "Staging", findings)] }),
    { maxFindings: 1 },
  );

  assert.match(markdown, /- Claim one\./);
  assert.doesNotMatch(markdown, /Claim two\./);
  assert.match(markdown, /… and 2 more findings not shown\./);
});

test("keeps the most severe findings when maxFindings cuts the list", () => {
  const markdown = renderReviewMarkdown(
    review({
      code_assessment: {
        id: "code-1",
        status: "COMPLETED",
        head_commit_sha: HEAD,
        base_commit_sha: HEAD,
        findings: [
          finding({ id: "note", severity: "NOTE", claim: "A note, recorded first." }),
        ],
      },
      assessments: [
        environment("env-1", "Staging", [
          finding({
            id: "critical",
            severity: "CRITICAL",
            claim: "Write access is open.",
          }),
          finding({
            id: "warning",
            severity: "WARNING",
            claim: "The handler ignores a failed write.",
          }),
        ]),
      ],
    }),
    { maxFindings: 1 },
  );

  assert.match(markdown, /#### CRITICAL\n\n- Write access is open\./);
  assert.doesNotMatch(markdown, /A note, recorded first\./);
  assert.doesNotMatch(markdown, /The handler ignores a failed write\./);
  assert.match(markdown, /… and 2 more findings not shown\./);
  assert.match(markdown, /3 findings \(1 CRITICAL, 1 WARNING, 1 NOTE\)/);
});

test("keeps the recorded order within a severity when maxFindings cuts the list", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Staging", [
          finding({ id: "note", severity: "NOTE", claim: "A note first." }),
          finding({
            id: "critical-a",
            severity: "CRITICAL",
            claim: "First critical.",
          }),
          finding({
            id: "critical-b",
            severity: "CRITICAL",
            claim: "Second critical.",
          }),
        ]),
      ],
    }),
    { maxFindings: 1 },
  );

  assert.match(markdown, /#### CRITICAL\n\n- First critical\./);
  assert.doesNotMatch(markdown, /Second critical\./);
  assert.doesNotMatch(markdown, /A note first\./);
  assert.match(markdown, /… and 2 more findings not shown\./);
});

test("links the review URL it was given and nothing else", () => {
  const markdown = renderReviewMarkdown(
    review({
      assessments: [
        environment("env-1", "Staging", [
          finding({ claim: "Read https://proofline.sh/docs/(v2) first." }),
        ]),
      ],
    }),
    { reviewUrl: "https://proofline.sh/reviews/(1111)" },
  );

  assert.match(
    markdown,
    /\[review\]\(https:\/\/proofline\.sh\/reviews\/%281111%29\)/,
  );
  assert.match(markdown, /https&#58;\/\/proofline\.sh\/docs\/\(v2\)/);
});

test("refuses a review that is not the one the caller requested", () => {
  assert.throws(
    () =>
      renderReviewMarkdown(review(), {
        requestedReviewId: "22222222-2222-4222-8222-222222222222",
      }),
    /requested review 22222222-2222-4222-8222-222222222222, but the server returned review 11111111-1111-4111-8111-111111111111; Markdown summary refused/,
  );
  assert.doesNotThrow(() =>
    renderReviewMarkdown(review(), {
      requestedReviewId: REVIEW_ID.toUpperCase(),
    }),
  );
});

test("refuses a review or options it cannot render", () => {
  assert.throws(() => renderReviewMarkdown(null), TypeError);
  assert.throws(() => renderReviewMarkdown({}), /id string/);
  assert.throws(() => renderReviewMarkdown(review({ status: "" })), /status/);
  assert.throws(
    () => renderReviewMarkdown(review({ assessments: null })),
    /assessment list/,
  );
  assert.throws(
    () => renderReviewMarkdown(review(), { reviewUrl: "javascript:alert(1)" }),
    /http or https URL/,
  );
  assert.throws(
    () => renderReviewMarkdown(review(), { maxFindings: 0 }),
    /maxFindings/,
  );
  assert.throws(
    () => renderReviewMarkdown(review(), { maxFindings: 1001 }),
    /maxFindings/,
  );
});

test("says so when a review recorded no findings", () => {
  const markdown = renderReviewMarkdown(
    review({ assessments: [environment("env-1", "Staging", [])] }),
  );

  assert.match(markdown, /· no findings\n/);
  assert.match(markdown, /No findings recorded\./);
  assert.doesNotMatch(markdown, /#### /);
});
