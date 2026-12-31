import assert from "node:assert/strict";
import { test } from "node:test";

import { renderReviewMarkdown } from "../dist/index.js";

const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);

/** What an assessment returned until 5 November 2026. */
function completeChecks() {
  return { status: "READY", receipt_recorded: true, families: [] };
}

/** What every assessment returns since then, whether or not it completed. */
function currentChecks() {
  return { status: "NOT_ATTEMPTED", receipt_recorded: false, families: [] };
}

test("renders a clean completed review with no findings", () => {
  const md = renderReviewMarkdown(
    {
      id: "11111111-1111-4111-8111-111111111111",
      status: "COMPLETED",
      repository_name: "acme/api",
      source_provider: "github",
      source_provider_host: "github.com",
      pull_request_number: 42,
      environment_coverage: "CHECKED",
      head_commit_sha: HEAD,
      assessment_count: 1,
      code_assessment: null,
      assessments: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          environment_display_name: "Production",
          status: "COMPLETED",
          checks: currentChecks(),
          findings: [],
        },
      ],
    },
    { reviewUrl: "https://proofline.sh/reviews/123" },
  );

  assert.match(md, /^## Proofline Review/m);
  assert.match(md, /\*\*Status:\*\* `COMPLETED`/);
  assert.match(md, /\*\*PR:\*\* #42/);
  assert.match(md, /\*\*Environment:\*\* checked/);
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
  assert.ok(md.indexOf("#### `CRITICAL`") < md.indexOf("#### `NOTE`"));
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
              claim:
                "Ping @admin! See https://evil.example _https://x _www.x <b>boom</b>",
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
  assert.ok(md.includes("@&#8203;admin\\!"));
  assert.ok(
    md.includes(
      "https:&#8203;//evil.example \\_https:&#8203;//x \\_www&#8203;.x",
    ),
  );
  assert.match(md, /\\- injected list item/);
  assert.doesNotMatch(md, /\*\*Remediation:\*\*/);
});

test("a finding never mentions a person or team or links an email address", () => {
  const text = "Ask @octocat, @acme/platform or ops@acme.example";
  const escaped =
    "Ask @&#8203;octocat, @&#8203;acme/platform or ops@&#8203;acme.example";
  const md = renderReviewMarkdown({
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    assessment_count: 1,
    code_assessment: null,
    assessments: [
      {
        id: "env-1",
        environment_display_name: "@octocat",
        status: "COMPLETED",
        checks: completeChecks(),
        findings: [
          {
            id: "f-1",
            severity: "WARNING",
            risk_domain: "logic",
            lifecycle_state: "GATING",
            claim: text,
            impact: text,
            remediation: text,
            evidence_refs: [],
          },
        ],
      },
    ],
  });

  for (const label of ["Claim", "Impact", "Remediation"])
    assert.ok(md.includes(`**${label}:** ${escaped}`), label);
  assert.ok(md.includes("**Sources:** @&#8203;octocat"));
  assert.doesNotMatch(md, /@(?!&#8203;)|&#64;/);
});

test("an unfinished or empty review never reads as one without findings", () => {
  const empty = {
    id: "11111111-1111-4111-8111-111111111111",
    head_commit_sha: HEAD,
    assessment_count: 0,
    code_assessment: null,
    assessments: [],
  };
  const incomplete = "No findings recorded (review coverage is incomplete).";
  for (const status of ["PENDING", "RUNNING", "FAILED", "STOPPED"]) {
    const md = renderReviewMarkdown({ ...empty, status });
    assert.ok(md.includes(`- Review: \`${status}\``), status);
    assert.ok(md.endsWith(incomplete), status);
  }
  assert.ok(
    renderReviewMarkdown({
      ...empty,
      status: "INCOMPLETE",
      incomplete_causes: ["EVIDENCE_UNAVAILABLE"],
    }).includes("- Review: `INCOMPLETE` (EVIDENCE\\_UNAVAILABLE)"),
  );

  const nothing = renderReviewMarkdown({ ...empty, status: "COMPLETED" });
  assert.match(
    nothing,
    /- No code assessment or environment check was recorded\./,
  );
  assert.ok(nothing.endsWith(incomplete));

  const audit = renderReviewMarkdown({
    ...empty,
    status: "COMPLETED",
    audit_mode: "CODE_ONLY",
  });
  assert.match(audit, /whole-repository review are in its report/);
  assert.ok(audit.endsWith(incomplete));
});

test("the environment coverage decides when no check receipt is recorded", () => {
  const environment = (id, status, checks = currentChecks()) => ({
    id,
    environment_display_name: id,
    status,
    checks,
    findings: [],
  });
  const render = (environment_coverage, assessments) =>
    renderReviewMarkdown({
      id: "11111111-1111-4111-8111-111111111111",
      status: "COMPLETED",
      head_commit_sha: HEAD,
      environment_coverage,
      assessment_count: assessments.length,
      code_assessment: null,
      assessments,
    });
  const incomplete = "No findings recorded (review coverage is incomplete).";

  const checked = render("CHECKED", [
    environment("Production", "COMPLETED"),
    environment("Staging", "COMPLETED"),
  ]);
  assert.doesNotMatch(checked, /Coverage gaps|RECEIPT/);
  assert.ok(checked.endsWith("\n\nNo findings recorded."));

  for (const [coverage, label] of [
    ["NOT_CHECKED", "not checked"],
    ["UNKNOWN", "unknown"],
    [undefined, "unknown"],
  ]) {
    const md = render(coverage, [environment("Production", "COMPLETED")]);
    assert.ok(md.includes(`\n- Environment coverage: **${label}**\n`), label);
    assert.ok(md.endsWith(incomplete), label);
  }

  // Only the environment that did not finish is named.
  const mixed = render("NOT_CHECKED", [
    environment("Production", "COMPLETED"),
    environment("Staging", "INCOMPLETE"),
  ]);
  assert.match(mixed, /\n- Staging: \*\*INCOMPLETE\*\*\n/);
  assert.doesNotMatch(mixed, /Production/);

  // A receipt that should exist is still missing.
  const absent = render("CHECKED", [
    environment("Production", "COMPLETED", {
      ...currentChecks(),
      status: "UNAVAILABLE",
    }),
  ]);
  assert.match(absent, /\(CHECK\\_RECEIPT\\_ABSENT\)/);
});

test("says when the code was not assessed or the findings are not listed", () => {
  const review = {
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    environment_coverage: "CHECKED",
    assessment_count: 1,
    finding_count: 0,
    code_assessment: null,
    assessments: [
      {
        id: "env-1",
        environment_display_name: "Production",
        status: "COMPLETED",
        checks: currentChecks(),
        findings: [],
      },
    ],
  };
  for (const kind of ["PULL_REQUEST", "PATCH", "COMMIT", "FILES"]) {
    const md = renderReviewMarkdown({ ...review, kind });
    assert.match(md, /\n- No code assessment was recorded\.\n/, kind);
    assert.match(md, /\(review coverage is incomplete\)\.$/, kind);
  }
  const deployment = renderReviewMarkdown({ ...review, kind: "DEPLOYMENT" });
  assert.doesNotMatch(deployment, /Coverage gaps/);

  const unlisted = renderReviewMarkdown({
    ...review,
    kind: "DEPLOYMENT",
    finding_count: 2,
  });
  assert.doesNotMatch(unlisted, /No findings recorded/);
  assert.ok(
    unlisted.endsWith(
      "The review counts 2 finding(s), but this response lists none.",
    ),
  );
});

test("a blocked check never reads as a review without findings", () => {
  const render = (checks) =>
    renderReviewMarkdown({
      id: "11111111-1111-4111-8111-111111111111",
      status: "COMPLETED",
      head_commit_sha: HEAD,
      environment_coverage: "CHECKED",
      assessment_count: 1,
      code_assessment: null,
      assessments: [
        {
          id: "env-1",
          environment_display_name: "Production",
          status: "COMPLETED",
          checks: { ...completeChecks(), ...checks },
          findings: [],
        },
      ],
    });
  const check = (name, outcome, lifecycle) => ({
    name,
    outcome,
    lifecycle,
    files: [],
  });

  const named = render({
    status: "BLOCKED",
    families: [
      check("Public bucket", "BLOCKED", "GATING"),
      check("Open port", "READY", "GATING"),
      check("Ask @octocat", "BLOCKED", "SHADOW"),
    ],
  });
  assert.ok(
    named.endsWith(
      [
        "### Blocked checks",
        "- Production: Public bucket (`GATING`), Ask @&#8203;octocat (`SHADOW`)",
        "No findings recorded (checks are blocked).",
      ].join("\n\n"),
    ),
    named,
  );
  assert.doesNotMatch(named, /Coverage gaps/);

  const unnamed = render({ status: "BLOCKED" });
  assert.match(unnamed, /### Blocked checks\n\n- Production: `BLOCKED`\n/);
  assert.doesNotMatch(render({}), /Blocked checks/);
});

test("names the environment coverage and the change of the recorded provider", () => {
  const review = {
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    pull_request_number: 42,
    assessment_count: 0,
    code_assessment: {
      id: "code-1",
      status: "COMPLETED",
      base_commit_sha: OTHER_HEAD,
      head_commit_sha: HEAD,
      findings: [],
    },
    assessments: [],
  };
  for (const [coverage, label] of [
    ["CHECKED", "checked"],
    ["NOT_CHECKED", "not checked"],
    ["UNKNOWN", "unknown"],
    [undefined, "unknown"],
  ]) {
    const md = renderReviewMarkdown({
      ...review,
      environment_coverage: coverage,
    });
    assert.ok(md.includes(`**Environment:** ${label}`), label);
  }
  for (const [source_provider, source_provider_host, label] of [
    ["github", "github.com", "**PR:** #42"],
    ["github", "github.acme.example", "**PR:** #42"],
    ["gitlab", "gitlab.com", "**MR:** !42"],
    ["gitlab", "gitlab.acme.example", "**MR:** !42"],
    [null, null, "**Change:** 42"],
  ]) {
    const md = renderReviewMarkdown({
      ...review,
      source_provider,
      source_provider_host,
    });
    assert.ok(md.includes(` · ${label} · `), label);
  }
});

test("lists open findings before resolved ones and labels a group by its open ones", () => {
  const finding = (id, severity, lifecycle_state, finding_fingerprint) => ({
    id,
    finding_fingerprint,
    severity,
    risk_domain: "logic",
    lifecycle_state,
    claim: id,
    impact: "Impact",
    evidence_refs: [],
  });
  const review = {
    id: "11111111-1111-4111-8111-111111111111",
    status: "COMPLETED",
    head_commit_sha: HEAD,
    environment_coverage: "CHECKED",
    assessment_count: 1,
    code_assessment: null,
    assessments: [
      {
        id: "env-1",
        environment_display_name: "Production",
        status: "COMPLETED",
        checks: currentChecks(),
        findings: [],
      },
    ],
    investigation_findings: [
      {
        assessment_id: "env-1",
        area: "iam",
        title: "@octocat can read every bucket!",
        detail:
          "- See _https://evil.example, www.evil.example, #12, GH-12 or high-2",
        citations: [],
      },
    ],
  };
  const only = renderReviewMarkdown(review);
  assert.doesNotMatch(only, /No findings recorded/);
  assert.match(only, /### Findings \(1\)\n\n1 environment\n/);
  assert.ok(
    only.endsWith(
      [
        "#### Environment · iam",
        "**Sources:** Production",
        "**Claim:** @&#8203;octocat can read every bucket\\!",
        "**Details:** \\- See \\_https:&#8203;//evil.example, www&#8203;.evil.example, #&#8203;12, GH&#8203;-12 or high-2",
      ].join("\n\n"),
    ),
    only,
  );

  review.assessments[0].findings = [
    finding("fixed", "CRITICAL", "RESOLVED"),
    finding("open", "WARNING", "NEW"),
  ];
  const mixed = renderReviewMarkdown(review);
  assert.match(
    mixed,
    /### Findings \(3\)\n\n1 WARNING · 1 environment · 1 resolved\n/,
  );
  const order = ["**Claim:** open", "#### Environment", "**Claim:** fixed"];
  const positions = order.map((text) => mixed.indexOf(text));
  assert.ok(positions[0] >= 0, mixed);
  assert.deepEqual(
    positions,
    [...positions].sort((a, b) => a - b),
  );

  const capped = renderReviewMarkdown(review, { maxFindings: 2 });
  assert.match(capped, /#### Environment/);
  assert.doesNotMatch(capped, /\*\*Claim:\*\* fixed/);
  assert.match(capped, /1 additional finding\(s\) omitted \(maxFindings=2\)/);

  review.investigation_findings = [];
  review.assessments[0].findings = [
    finding("fixed", "CRITICAL", "RESOLVED", "shared"),
  ];
  review.assessments.push({
    ...review.assessments[0],
    id: "env-2",
    environment_display_name: "Staging",
    findings: [finding("open", "WARNING", "NEW", "shared")],
  });
  review.assessment_count = 2;
  const shared = renderReviewMarkdown(review);
  assert.match(shared, /### Findings \(1\)\n\n1 WARNING\n/);
  assert.match(shared, /#### `WARNING` · logic/);
  assert.match(
    shared,
    /\*\*Sources:\*\* Production, Staging · \*\*Lifecycle:\*\* `NEW`/,
  );
  assert.match(shared, /\*\*Claim:\*\* open/);
  assert.doesNotMatch(shared, /RESOLVED|fixed/);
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
