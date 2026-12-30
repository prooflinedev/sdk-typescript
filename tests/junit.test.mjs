import assert from "node:assert/strict";
import { test } from "node:test";

import { renderReviewJunit } from "../dist/index.js";

function hasDisallowedControls(text) {
  for (const char of text) {
    const code = char.codePointAt(0);
    if (
      (code < 0x20 && code !== 0x0a && code !== 0x0d) ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x202e ||
      (code >= 0xd800 && code <= 0xdfff)
    ) {
      return true;
    }
  }
  return false;
}

const HEAD = "a".repeat(40);
const OTHER_HEAD = "b".repeat(40);
const REVIEW_ID = "11111111-1111-4111-8111-111111111111";
const ASSESSMENT_ID = "22222222-2222-4222-8222-222222222222";

function completeChecks() {
  return { status: "READY", receipt_recorded: true, families: [] };
}

function assessment(overrides = {}) {
  return {
    id: ASSESSMENT_ID,
    environment_display_name: "Production",
    status: "COMPLETED",
    checks: completeChecks(),
    findings: [],
    ...overrides,
  };
}

function finding(overrides = {}) {
  return {
    id: "f-1",
    finding_fingerprint: "fp-1",
    severity: "CRITICAL",
    risk_domain: "authorization",
    lifecycle_state: "GATING",
    claim: "Missing tenant check",
    impact: "Cross-tenant read possible",
    remediation: "Scope the query by organization_id",
    evidence_refs: [],
    ...overrides,
  };
}

function verifiedRef(overrides = {}) {
  return {
    kind: "repository_file",
    companion_repository: null,
    provenance_status: "VERIFIED_REPOSITORY_READ",
    commit_sha: HEAD,
    repository_path: "src/auth/tenant.ts",
    start_line: 42,
    end_line: 42,
    ...overrides,
  };
}

function review(overrides = {}) {
  return {
    id: REVIEW_ID,
    status: "COMPLETED",
    head_commit_sha: HEAD,
    assessment_count: 1,
    code_assessment: null,
    assessments: [assessment()],
    ...overrides,
  };
}

function xmlDocument(body) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body}\n`;
}

test("renders a complete review without findings as one passing testcase", () => {
  const xml = renderReviewJunit(review());

  assert.equal(
    xml,
    xmlDocument(
      [
        '<testsuites name="proofline" tests="1" failures="0" errors="0" skipped="0" time="0">',
        '  <testsuite name="proofline-review" tests="1" failures="0" errors="0" skipped="0" time="0">',
        '    <testcase classname="proofline" name="review completeness" />',
        "  </testsuite>",
        "</testsuites>",
      ].join("\n"),
    ),
  );
});

test("renders one failure testcase per finding group, sorted by severity", () => {
  const xml = renderReviewJunit(
    review({
      assessment_count: 2,
      assessments: [
        assessment({
          findings: [
            finding({
              id: "f-note",
              finding_fingerprint: "fp-note",
              severity: "NOTE",
              claim: "Unused helper",
            }),
            finding({
              id: "f-serious",
              finding_fingerprint: "fp-serious",
              severity: "SERIOUS",
              claim: "Missing timeout",
            }),
          ],
        }),
        assessment({
          id: "33333333-3333-4333-8333-333333333333",
          environment_display_name: "Staging",
          findings: [
            finding({
              id: "f-critical",
              finding_fingerprint: "fp-critical",
              severity: "CRITICAL",
              claim: "Writes production data",
            }),
            finding({
              id: "f-warning",
              finding_fingerprint: "fp-warning",
              severity: "WARNING",
              claim: "Retry storm on 429",
            }),
          ],
        }),
      ],
    }),
  );

  assert.match(xml, /<testsuites name="proofline" tests="5" failures="4"/);
  assert.match(
    xml,
    /<testsuite name="proofline-review" tests="5" failures="4"/,
  );
  const order = [
    "Writes production data",
    "Missing timeout",
    "Retry storm on 429",
    "Unused helper",
  ].map((name) => xml.indexOf(`name="${name}"`));
  assert.ok(order.every((index) => index > 0));
  assert.deepEqual(
    [...order].sort((left, right) => left - right),
    order,
  );
  assert.match(
    xml,
    /<failure type="CRITICAL" message="Writes production data">/,
  );
  assert.match(xml, /Sources: Staging/);
  assert.match(
    xml,
    /<testcase classname="proofline\.Staging" name="Writes production data">/,
  );
});

test("deduplicates findings with the same fingerprint across sources", () => {
  const xml = renderReviewJunit(
    review({
      assessment_count: 1,
      code_assessment: {
        id: "code-1",
        status: "COMPLETED",
        findings: [
          finding({
            id: "f-code",
            finding_fingerprint: "fp-shared",
            severity: "WARNING",
          }),
        ],
      },
      assessments: [
        assessment({
          findings: [
            finding({
              id: "f-prod",
              finding_fingerprint: "fp-shared",
              severity: "CRITICAL",
            }),
          ],
        }),
      ],
    }),
  );

  assert.match(xml, /tests="2" failures="1"/);
  assert.equal(xml.match(/<testcase classname="proofline\./g)?.length, 1);
  assert.match(
    xml,
    /<testcase classname="proofline\.code" name="Missing tenant check">/,
  );
  assert.match(xml, /<failure type="CRITICAL"/);
  assert.match(xml, /Sources: code, Production/);
  assert.match(xml, /Occurrences: 2/);
});

test("adds file and line attributes only for verified locations at the head commit", () => {
  const verified = renderReviewJunit(
    review({
      assessments: [
        assessment({
          findings: [
            finding({
              evidence_refs: [verifiedRef({ start_line: 10, end_line: 14 })],
            }),
          ],
        }),
      ],
    }),
  );
  assert.match(
    verified,
    /<testcase classname="proofline\.Production" name="Missing tenant check" file="src\/auth\/tenant\.ts" line="10">/,
  );
  assert.match(verified, /Location: src\/auth\/tenant\.ts:10-14/);

  const unverified = renderReviewJunit(
    review({
      assessments: [
        assessment({
          findings: [
            finding({
              evidence_refs: [
                verifiedRef({ commit_sha: OTHER_HEAD }),
                verifiedRef({ provenance_status: "UNVERIFIED" }),
                verifiedRef({ companion_repository: "other/repo" }),
                verifiedRef({ repository_path: "" }),
                verifiedRef({ start_line: 0 }),
                verifiedRef({ start_line: 20, end_line: 10 }),
              ],
            }),
          ],
        }),
      ],
    }),
  );
  assert.doesNotMatch(unverified, / file="/);
  assert.doesNotMatch(unverified, / line="/);
  assert.doesNotMatch(unverified, /Location:/);
});

test("keeps an uppercase head commit match case-insensitive", () => {
  const xml = renderReviewJunit(
    review({
      head_commit_sha: HEAD.toUpperCase(),
      assessments: [
        assessment({
          findings: [
            finding({ evidence_refs: [verifiedRef({ commit_sha: HEAD })] }),
          ],
        }),
      ],
    }),
  );
  assert.match(xml, / file="src\/auth\/tenant\.ts" line="42"/);
});

test("escapes XML and neutralises control, bidi and lone surrogate characters", () => {
  const xml = renderReviewJunit(
    review({
      assessments: [
        assessment({
          findings: [
            finding({
              claim: "Inject <script>&\"' \u0000\u0007\u200b\u202e end",
              impact: "Line one\nLine two",
              remediation: "Fix \uD800 now",
            }),
          ],
        }),
      ],
    }),
  );

  assert.equal(hasDisallowedControls(xml), false);
  assert.match(
    xml,
    /name="Inject &lt;script&gt;&amp;&quot;&apos; \uFFFD\uFFFD\u200b\uFFFD end"/,
  );
  assert.match(xml, /Impact: Line one\nLine two/);
  assert.match(xml, /Fix \uFFFD now/);
  assert.ok(!xml.includes("<script>"));
});

test("truncates the testcase name to 200 code points without splitting astral characters", () => {
  const longClaim = "🚀".repeat(250);
  const xml = renderReviewJunit(
    review({
      assessments: [assessment({ findings: [finding({ claim: longClaim })] })],
    }),
  );
  const match = xml.match(
    /<testcase classname="proofline\.Production" name="([^"]+)"/u,
  );
  const name = match?.[1] ?? "";
  const codePoints = Array.from(name);
  assert.equal(codePoints.length, 200);
  assert.equal(codePoints.at(-1), "…");
  assert.equal(
    codePoints.slice(0, 199).every((char) => char === "🚀"),
    true,
  );
});

test("falls back to the finding id when the claim is empty", () => {
  const xml = renderReviewJunit(
    review({
      assessments: [
        assessment({ findings: [finding({ id: "finding-42", claim: "   " })] }),
      ],
    }),
  );
  assert.match(xml, /name="Finding finding-42"/);
});

test("reports an incomplete review as a failing completeness testcase", () => {
  const xml = renderReviewJunit(
    review({
      status: "INCOMPLETE",
      assessment_count: 2,
      assessments: [
        assessment({
          status: "INCOMPLETE",
          reason_codes: ["EVIDENCE_UNAVAILABLE"],
          checks: { status: "PENDING", receipt_recorded: false, families: [] },
        }),
      ],
      code_assessment: {
        id: "code-1",
        status: "INCOMPLETE",
        incompleteness_kind: "MODEL_BUDGET_EXHAUSTED",
        findings: [],
      },
    }),
  );

  assert.match(xml, /tests="1" failures="1"/);
  assert.match(
    xml,
    /<failure type="INCOMPLETE_REVIEW" message="Review incomplete: 3 completeness problem\(s\)">/,
  );
  assert.match(xml, /Code assessment: INCOMPLETE \(MODEL_BUDGET_EXHAUSTED\)/);
  assert.match(xml, /Expected 2 environment assessment\(s\), received 1\./);
  assert.match(
    xml,
    /Production: INCOMPLETE \(EVIDENCE_UNAVAILABLE, CHECK_RECEIPT_ABSENT\)/,
  );
  assert.match(
    xml,
    /<testcase classname="proofline" name="review completeness">/,
  );
});

test("uses the requested suite name and validates it", () => {
  const xml = renderReviewJunit(review(), { suiteName: "my-<suite>" });
  assert.match(xml, /<testsuite name="my-&lt;suite&gt;"/);
  assert.throws(
    () => renderReviewJunit(review(), { suiteName: "" }),
    TypeError,
  );
  assert.throws(() => renderReviewJunit(review(), { suiteName: 7 }), TypeError);
  assert.throws(() => renderReviewJunit(review(), "proofline"), TypeError);
});

test("rejects malformed review inputs", () => {
  assert.throws(() => renderReviewJunit(null), TypeError);
  assert.throws(() => renderReviewJunit({}), TypeError);
  assert.throws(() => renderReviewJunit(review({ id: "" })), TypeError);
  assert.throws(
    () => renderReviewJunit(review({ assessments: null })),
    TypeError,
  );
  assert.throws(
    () => renderReviewJunit(review({ assessment_count: -1 })),
    TypeError,
  );
  assert.throws(
    () =>
      renderReviewJunit(
        review({ assessments: [assessment({ findings: null })] }),
      ),
    TypeError,
  );
  assert.throws(
    () =>
      renderReviewJunit(
        review({ code_assessment: { id: "code-1", status: "COMPLETED" } }),
      ),
    TypeError,
  );
});

test("is deterministic and does not mutate the review", () => {
  const input = review({
    assessments: [
      assessment({ findings: [finding({ evidence_refs: [verifiedRef()] })] }),
    ],
  });
  const before = JSON.stringify(input);
  const first = renderReviewJunit(input);
  const second = renderReviewJunit(input);
  assert.equal(first, second);
  assert.equal(JSON.stringify(input), before);
  assert.doesNotMatch(first, /\d{4}-\d{2}-\d{2}T/);
});

test("omits the location for a finding without evidence references", () => {
  const xml = renderReviewJunit(
    review({ assessments: [assessment({ findings: [finding()] })] }),
  );
  assert.doesNotMatch(xml, / file="/);
  assert.doesNotMatch(xml, / line="/);
  assert.match(xml, /Sources: Production/);
  assert.match(xml, /Domain: authorization/);
  assert.match(xml, /Finding IDs: f-1/);
  assert.match(xml, /Fingerprint: fp-1/);
});
