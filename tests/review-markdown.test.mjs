import assert from "node:assert/strict";
import { test } from "node:test";

import { renderReviewMarkdown } from "../dist/index.js";

const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);

function completeChecks() {
  return { status: "READY", receipt_recorded: true, families: [] };
}

test("renders a clean completed review with no findings", () => {
  const md = renderReviewMarkdown(
    {
      id: "11111111-1111-4111-8111-111111111111",
      status: "COMPLETED",
      repository_name: "acme/api",
      pull_request_number: 42,
      head_commit_sha: HEAD,
      assessment_count: 1,
      code_assessment: null,
      assessments: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          environment_display_name: "Production",
          status: "COMPLETED",
          checks: completeChecks(),
          findings: [],
        },
      ],
    },
    { reviewUrl: "https://proofline.sh/reviews/123" },
  );

  assert.match(md, /^## Proofline Review/m);
  assert.match(md, /\*\*Status:\*\* `COMPLETED`/);
  assert.match(md, /\*\*PR:\*\* #42/);
  assert.match(
    md,
    /\[View in Proofline\]\(https:\/\/proofline\.sh\/reviews\/123\)/,
  );
  assert.match(md, /No findings recorded\./);
  assert.doesNotMatch(md, /Coverage gaps/);
});

test("deduplicates fingerprints across sources and sorts by severity", () => {
  const md = renderReviewMarkdown({
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    assessment_count: 1,
    code_assessment: {
      id: "code-1",
      status: "COMPLETED",
      base_commit_sha: OTHER_HEAD,
      head_commit_sha: HEAD,
      findings: [
        {
          id: "f-note",
          finding_fingerprint: "fp-note",
          severity: "NOTE",
          risk_domain: "maintainability",
          lifecycle_state: "SHADOW",
          claim: "Unused helper",
          impact: "Minor noise",
          remediation: "Remove helper",
          evidence_refs: [],
        },
        {
          id: "f-crit-code",
          finding_fingerprint: "fp-crit",
          severity: "CRITICAL",
          risk_domain: "authorization",
          lifecycle_state: "GATING",
          claim: "Missing tenant check",
          impact: "Cross-tenant read possible",
          remediation: "Scope query by org_id",
          evidence_refs: [
            {
              kind: "repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: HEAD,
              repository_path: "src/routes.ts",
              start_line: 12,
              end_line: 18,
            },
            {
              kind: "repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: OTHER_HEAD,
              repository_path: "src/stale.ts",
              start_line: 1,
              end_line: 2,
            },
          ],
        },
      ],
    },
    assessments: [
      {
        id: "env-1",
        environment_display_name: "Staging",
        status: "COMPLETED",
        checks: completeChecks(),
        findings: [
          {
            id: "f-crit-env",
            finding_fingerprint: "fp-crit",
            severity: "WARNING",
            risk_domain: "application_security",
            lifecycle_state: "GATING",
            claim: "Duplicate env observation",
            impact: "Cross-tenant read possible",
            evidence_refs: [],
          },
        ],
      },
    ],
  });

  assert.match(md, /### Findings \(2\)/);
  assert.match(md, /1 CRITICAL · 1 NOTE/);
  assert.ok(md.indexOf("CRITICAL") < md.indexOf("NOTE"));
  assert.match(md, /\*\*Sources:\*\* Code, Staging/);
  assert.match(md, /\*\*Locations:\*\* src\/routes\.ts:12-18/);
  assert.doesNotMatch(md, /stale\.ts/);
  assert.match(md, /\*\*Remediation:\*\* Scope query by org\\_id/);
});

test("escapes untrusted markdown, HTML, mentions, autolinks, and unsafe reviewUrl", () => {
  const md = renderReviewMarkdown(
    {
      id: "11111111-1111-4111-8111-111111111111",
      status: "COMPLETED",
      head_commit_sha: HEAD,
      assessment_count: 1,
      code_assessment: null,
      assessments: [
        {
          id: "env-1",
          environment_display_name: "Prod <script>",
          status: "COMPLETED",
          checks: completeChecks(),
          findings: [
            {
              id: "f-1",
              severity: "SERIOUS",
              risk_domain: "injection",
              lifecycle_state: "GATING",
              claim: "Ping @admin see https://evil.example <b>boom</b>",
              impact: "- injected list item",
              remediation: "Sanitize input",
              evidence_refs: [],
            },
          ],
        },
      ],
    },
    {
      reviewUrl: "javascript:alert(1)",
      includeRemediation: false,
    },
  );

  assert.doesNotMatch(md, /javascript:/i);
  assert.doesNotMatch(md, /<script>/);
  assert.doesNotMatch(md, /<b>boom<\/b>/);
  assert.match(md, /&#64;admin/);
  assert.match(md, /https&#58;\/\/evil\.example/);
  assert.match(md, /\\- injected list item/);
  assert.doesNotMatch(md, /\*\*Remediation:\*\*/);
});

test("discloses incomplete assessments and enforces maxFindings truncation", () => {
  const findings = [0, 1, 2].map((i) => ({
    id: `f-${i}`,
    severity: "WARNING",
    risk_domain: "error_handling",
    lifecycle_state: "SHADOW",
    claim: `Issue ${i}`,
    impact: `Impact ${i}`,
    evidence_refs: [],
  }));

  const md = renderReviewMarkdown(
    {
      id: "11111111-1111-4111-8111-111111111111",
      status: "INCOMPLETE",
      head_commit_sha: HEAD,
      assessment_count: 2,
      code_assessment: {
        id: "code-1",
        status: "INCOMPLETE",
        base_commit_sha: OTHER_HEAD,
        head_commit_sha: HEAD,
        reason_codes: ["TIMEOUT"],
        findings,
      },
      assessments: [
        {
          id: "env-1",
          environment_display_name: "Production",
          status: "INCOMPLETE",
          reason_codes: ["ENV_DOWN"],
          checks: { status: "UNKNOWN", receipt_recorded: false, families: [] },
          findings: [],
        },
      ],
    },
    { maxFindings: 1 },
  );

  assert.match(md, /### Coverage gaps/);
  assert.match(md, /TIMEOUT/);
  assert.match(
    md,
    /Expected \*\*2\*\* environment assessment\(s\), received \*\*1\*\*\./,
  );
  assert.match(md, /CHECK\\_RECEIPT\\_ABSENT/);
  assert.match(md, /2 additional finding\(s\) omitted \(maxFindings=1\)\./);
});

test("renders code spans without literal escapes and handles embedded backticks", () => {
  const md = renderReviewMarkdown({
    id: "11111111-1111-4111-8111-111111111111",
    status: "FUTURE_REVIEW",
    head_commit_sha: HEAD,
    assessment_count: 1,
    code_assessment: null,
    assessments: [
      {
        id: "env-1",
        environment_display_name: "Production",
        status: "COMPLETED",
        checks: completeChecks(),
        findings: [
          {
            id: "f-code-span",
            severity: "HIGH`RISK",
            risk_domain: "logic",
            lifecycle_state: "`PRE_RELEASE`",
            claim: "Edge case",
            impact: "Rendering issue",
            evidence_refs: [],
          },
        ],
      },
    ],
  });

  assert.match(md, /\*\*Status:\*\* `FUTURE_REVIEW`/);
  assert.doesNotMatch(md, /FUTURE\\_REVIEW/);
  assert.match(md, /#### ``HIGH`RISK`` · logic/);
  assert.match(md, /\*\*Lifecycle:\*\* `` `PRE_RELEASE` ``/);
});

test("rejects malformed review or options", () => {
  assert.throws(() => renderReviewMarkdown(null), TypeError);
  assert.throws(
    () =>
      renderReviewMarkdown({
        id: "x",
        status: "COMPLETED",
        assessment_count: -1,
        assessments: [],
      }),
    TypeError,
  );
  assert.throws(
    () =>
      renderReviewMarkdown(
        {
          id: "x",
          status: "COMPLETED",
          assessment_count: 0,
          assessments: [],
        },
        { maxFindings: 0 },
      ),
    TypeError,
  );
});

test("refuses a malformed review document instead of failing inside the renderer", () => {
  const review = (overrides) => ({
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    assessment_count: 1,
    code_assessment: null,
    assessments: [],
    ...overrides,
  });
  const assessment = (overrides) => ({
    id: "env-1",
    environment_display_name: "Production",
    status: "COMPLETED",
    checks: completeChecks(),
    findings: [],
    ...overrides,
  });
  const finding = (overrides) => ({
    id: "f-1",
    severity: "WARNING",
    risk_domain: "error_handling",
    lifecycle_state: "SHADOW",
    claim: "Claim",
    impact: "Impact",
    evidence_refs: [],
    ...overrides,
  });
  const cases = [
    {
      name: "an assessment without a findings array",
      review: review({ assessments: [assessment({ findings: undefined })] }),
      message: /contains a malformed assessment; Markdown export refused/,
    },
    {
      name: "a finding without a risk domain",
      review: review({
        assessments: [
          assessment({ findings: [finding({ risk_domain: undefined })] }),
        ],
      }),
      message: /contains a malformed finding; Markdown export refused/,
    },
    {
      name: "a finding with a non-string severity",
      review: review({
        assessments: [assessment({ findings: [finding({ severity: 7 })] })],
      }),
      message: /contains a malformed finding; Markdown export refused/,
    },
    {
      name: "an assessment with a non-string environment display name",
      review: review({
        assessments: [
          assessment({ environment_display_name: 42, findings: [finding({})] }),
        ],
      }),
      message: /contains a malformed assessment; Markdown export refused/,
    },
    {
      name: "a blank status that would render an empty code span",
      review: review({ status: " " }),
      message:
        /review 11111111-1111-4111-8111-111111111111 does not record a status/,
    },
  ];
  // Collect every mismatch so one run shows each malformed case at once.
  const mismatches = [];
  for (const { name, review: document, message } of cases) {
    try {
      renderReviewMarkdown(document);
      mismatches.push(`${name}: rendered without refusing`);
    } catch (error) {
      if (error.name !== "TypeError" || !message.test(error.message))
        mismatches.push(`${name}: ${error.name}: ${error.message}`);
    }
  }
  assert.deepEqual(mismatches, []);
});

test("discloses a review with no assessments and no code assessment as unavailable", () => {
  const md = renderReviewMarkdown({
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    assessment_count: 0,
    code_assessment: null,
    assessments: [],
  });
  assert.match(
    md,
    /Code assessment: \*\*UNAVAILABLE\*\* \(CODE_ASSESSMENT_UNAVAILABLE\)/,
  );
  assert.match(md, /No findings recorded \(review coverage is incomplete\)\./);
});

test("discloses a malformed code assessment as unavailable instead of crashing", () => {
  const review = (codeAssessment) => ({
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    assessment_count: 0,
    code_assessment: codeAssessment,
    assessments: [],
  });
  const unusable = [
    {
      name: "without a findings array",
      code: { id: "code-1", status: "COMPLETED" },
    },
    {
      name: "whose findings are malformed",
      code: {
        id: "code-1",
        status: "COMPLETED",
        findings: [{ id: "f-1", severity: "WARNING", claim: "Claim" }],
      },
    },
  ];
  for (const { name, code } of unusable) {
    const md = renderReviewMarkdown(review(code));
    assert.match(
      md,
      /Code assessment: \*\*UNAVAILABLE\*\* \(CODE_ASSESSMENT_UNAVAILABLE\)/,
      name,
    );
    assert.match(
      md,
      /No findings recorded \(review coverage is incomplete\)\./,
      name,
    );
  }
  const rendered = renderReviewMarkdown(
    review({
      id: "code-1",
      status: "COMPLETED",
      findings: [
        {
          id: "f-1",
          severity: "SERIOUS",
          risk_domain: "injection",
          lifecycle_state: "GATING",
          claim: "Unescaped input",
          impact: "Injection",
          evidence_refs: [],
        },
      ],
    }),
  );
  assert.match(rendered, /#### `SERIOUS` · injection/);
  assert.doesNotMatch(rendered, /CODE_ASSESSMENT_UNAVAILABLE/);
});
