import assert from "node:assert/strict";
import { test } from "node:test";

import { groupReviewFindings, summarizeReviewFindings } from "../dist/index.js";

test("groups repeated fingerprints while retaining each assessment occurrence", () => {
  const code = { id: "code-occurrence", finding_fingerprint: "series-a" };
  const staging = { id: "staging-occurrence", finding_fingerprint: "series-a" };
  const production = {
    id: "production-occurrence",
    finding_fingerprint: "series-b",
  };
  const result = groupReviewFindings({
    code_assessment: { id: "code", findings: [code] },
    assessments: [
      {
        id: "staging",
        environment_display_name: "Staging",
        findings: [staging],
      },
      {
        id: "production",
        environment_display_name: "Production",
        findings: [production],
      },
    ],
  });
  assert.deepEqual(result, [
    {
      fingerprint: "series-a",
      occurrences: [
        { finding: code, source: { kind: "code", assessmentId: "code" } },
        {
          finding: staging,
          source: {
            kind: "environment",
            assessmentId: "staging",
            environmentDisplayName: "Staging",
          },
        },
      ],
    },
    {
      fingerprint: "series-b",
      occurrences: [
        {
          finding: production,
          source: {
            kind: "environment",
            assessmentId: "production",
            environmentDisplayName: "Production",
          },
        },
      ],
    },
  ]);
  assert.equal(result[0].occurrences[0].finding, code);
});

test("keeps historical findings with no supplied fingerprint in separate groups", () => {
  const findings = [
    { id: "one", claim: "Matching text" },
    { id: "two", claim: "Matching text", finding_fingerprint: null },
    { id: "three", claim: "Matching text", finding_fingerprint: "" },
  ];
  const result = groupReviewFindings({
    code_assessment: null,
    assessments: [
      { id: "staging", environment_display_name: "Staging", findings },
    ],
  });

  assert.deepEqual(
    result.map(({ fingerprint, occurrences }) => [
      fingerprint,
      occurrences.map(({ finding }) => finding.id),
    ]),
    [
      [null, ["one"]],
      [null, ["two"]],
      [null, ["three"]],
    ],
  );
  assert.deepEqual(groupReviewFindings({ assessments: [] }), []);
});

test("summarizes findings once per group for reporting and CI gates", () => {
  const finding = (id, fingerprint, severity, lifecycle_state) => ({
    id,
    finding_fingerprint: fingerprint,
    severity,
    lifecycle_state,
  });
  const summary = summarizeReviewFindings({
    code_assessment: {
      id: "code",
      findings: [
        finding("a-code", "series-a", "WARNING", "RESOLVED"),
        finding("b-code", "series-b", "WARNING", "NEW"),
        finding("loose", null, "WARNING", "RESOLVED"),
      ],
    },
    assessments: [
      {
        id: "staging",
        environment_display_name: "Staging",
        findings: [
          finding("a-staging", "series-a", "SERIOUS", "UNCHANGED"),
          finding("c-staging", "series-c", "SERIOUS", "RESOLVED"),
          finding("d-staging", "series-d", "INFORMATIONAL", "NEW"),
        ],
      },
    ],
  });
  assert.deepEqual(summary, {
    groups: 5,
    occurrences: 6,
    bySeverity: { SERIOUS: 2, WARNING: 2, INFORMATIONAL: 1 },
    unresolved: 3,
    unresolvedSerious: 1,
  });
});

test("summarizes an empty review and keeps unusual severities as own counts", () => {
  assert.deepEqual(summarizeReviewFindings({ assessments: [] }), {
    groups: 0,
    occurrences: 0,
    bySeverity: {},
    unresolved: 0,
    unresolvedSerious: 0,
  });
  const summary = summarizeReviewFindings({
    code_assessment: {
      id: "code",
      findings: [{ id: "x", severity: "__proto__", lifecycle_state: "NEW" }],
    },
    assessments: [],
  });
  assert.equal(Object.getPrototypeOf(summary.bySeverity), Object.prototype);
  assert.equal(Object.hasOwn(summary.bySeverity, "__proto__"), true);
  assert.equal(summary.bySeverity.__proto__, 1);
  assert.equal(summary.unresolved, 1);
  assert.equal(summary.unresolvedSerious, 0);
});
