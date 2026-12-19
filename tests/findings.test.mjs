import assert from "node:assert/strict";
import { test } from "node:test";

import { groupReviewFindings } from "../dist/index.js";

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
