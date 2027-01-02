import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { renderReviewSarif } from "../dist/index.js";

const HEAD_SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const SHA256_HEAD = "c".repeat(64);
const BASE_SHA = "d".repeat(40);
const REVIEW_ID = "01944c2e-5b7f-7a10-8a11-000000000001";
const ORG_ID = "01944c2e-5b7f-7a10-8a11-000000000002";
const ENV_ASSESSMENT_ID = "01944c2e-5b7f-7a10-8a11-000000000010";
const CODE_ASSESSMENT_ID = "01944c2e-5b7f-7a10-8a11-000000000020";

function makeFinding(overrides = {}) {
  return {
    id: "01944c2e-5b7f-7a10-8a11-000000000100",
    finding_fingerprint: "fp-iam-wildcard",
    severity: "SERIOUS",
    risk_domain: "iam_permissions",
    claim: "IAM policy grants wildcard s3:* access",
    impact: "Any compromise of the worker can read or delete all buckets",
    lifecycle_state: "NEW",
    remediation: "Restrict the statement to the deployment bucket prefix",
    evidence_refs: [],
    rule_refs: [],
    ...overrides,
  };
}

function makeAssessment(overrides = {}) {
  return {
    id: ENV_ASSESSMENT_ID,
    environment_display_name: "prod",
    status: "COMPLETED",
    checks: {
      status: "READY",
      receipt_recorded: true,
      families: [{ name: "iam", outcome: "READY", lifecycle: "GATING" }],
    },
    findings: [],
    ...overrides,
  };
}

function makeReview(overrides = {}) {
  return {
    id: REVIEW_ID,
    kind: "PULL_REQUEST",
    status: "COMPLETED",
    head_commit_sha: HEAD_SHA,
    base_commit_sha: BASE_SHA,
    repository_full_name: "acme/infra",
    pull_request_number: 42,
    run_number: 3,
    environment_coverage: "CHECKED",
    assessment_count: 1,
    assessments: [makeAssessment()],
    code_assessment: null,
    ...overrides,
  };
}

test("emits SARIF locations only for verified repository_file reads at the reviewed head", () => {
  const review = makeReview({
    head_commit_sha: HEAD_SHA.toUpperCase(),
    assessments: [
      makeAssessment({
        findings: [
          makeFinding({
            evidence_refs: [
              // Must be skipped: wrong commit SHA
              {
                kind: "repository_file",
                label: "infra/old.tf:1-5",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: OTHER_SHA,
                repository_path: "infra/old.tf",
                start_line: 1,
                end_line: 5,
              },
              // Must be skipped: unverified provenance
              {
                kind: "repository_file",
                label: "infra/unverified.tf:10-12",
                provenance_status: "PROVIDER_REFERENCE",
                commit_sha: HEAD_SHA,
                repository_path: "infra/unverified.tf",
                start_line: 10,
                end_line: 12,
              },
              // Eligible primary location (uppercase SHA + space & reserved chars in path)
              {
                kind: "repository_file",
                label: "infra/iam policy (v1)!.tf:14-20",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: HEAD_SHA.toUpperCase(),
                repository_path: "infra/iam policy (v1)!.tf",
                start_line: 14,
                end_line: 20,
              },
              // Duplicate of primary -> deduplicated
              {
                kind: "repository_file",
                label: "infra/iam policy (v1)!.tf:14-20",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: HEAD_SHA,
                repository_path: "infra/iam policy (v1)!.tf",
                start_line: 14,
                end_line: 20,
              },
              // Second distinct verified location -> relatedLocations
              {
                kind: "repository_file",
                label: "infra/role.tf:30",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: HEAD_SHA,
                repository_path: "infra/role.tf",
                start_line: 30,
                end_line: null,
              },
              // Companion repo -> never locatable
              {
                kind: "companion_repository_file",
                label: "acme/terraform-modules:iam.tf:4",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: HEAD_SHA,
                companion_repository: "acme/terraform-modules",
                repository_path: "iam.tf",
                start_line: 4,
                end_line: 8,
              },
              // Non-code reference -> never locatable
              {
                kind: "world_entity",
                label: "aws_iam_role.worker",
                provenance_status: "PINNED_WORLD_ENTITY",
              },
            ],
          }),
        ],
      }),
    ],
  });

  const sarif = renderReviewSarif(review, {
    requestedReviewId: REVIEW_ID.toUpperCase(),
    organizationId: ORG_ID,
    reviewUrl: `https://proofline.sh/orgs/${ORG_ID}/reviews/${REVIEW_ID}`,
  });

  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs.length, 1);
  const run = sarif.runs[0];
  assert.equal("versionControlProvenance" in run, false);
  assert.equal(run.tool.driver.name, "Proofline");
  assert.equal(run.tool.driver.rules.length, 18);
  assert.equal(run.invocations[0].executionSuccessful, true);
  assert.deepEqual(run.invocations[0].toolExecutionNotifications, []);
  assert.equal(run.properties.headCommitSha, HEAD_SHA);
  assert.equal(run.properties.organizationId, ORG_ID);
  assert.equal(run.properties.outcome, "COMPLETED");

  assert.equal(run.results.length, 1);
  const result = run.results[0];
  assert.equal(result.ruleId, "iam_permissions");
  assert.equal(result.ruleIndex, 4);
  assert.equal(result.level, "error");
  assert.deepEqual(result.partialFingerprints, {
    "prooflineFinding/v1": "fp-iam-wildcard",
  });
  assert.deepEqual(result.locations, [
    {
      physicalLocation: {
        artifactLocation: {
          uri: "infra/iam%20policy%20%28v1%29%21.tf",
          uriBaseId: "%SRCROOT%",
        },
        region: { startLine: 14, endLine: 20 },
      },
    },
  ]);
  assert.deepEqual(result.relatedLocations, [
    {
      physicalLocation: {
        artifactLocation: {
          uri: "infra/role.tf",
          uriBaseId: "%SRCROOT%",
        },
        region: { startLine: 30, endLine: 30 },
      },
    },
  ]);
  assert.equal(result.properties.locationStatus, "LOCATED");
  assert.deepEqual(
    result.properties.evidenceReferences.map((e) => e.locationStatus),
    [
      "DIFFERENT_COMMIT",
      "UNVERIFIED_PROVENANCE",
      "LOCATED",
      "LOCATED",
      "LOCATED",
      "COMPANION_REPOSITORY",
      "NON_CODE_REFERENCE",
    ],
  );
});

test("never lets mismatched, unverified, malformed-path, or invalid-region refs supply a location", () => {
  const review = makeReview({
    head_commit_sha: SHA256_HEAD,
    assessments: [
      makeAssessment({
        findings: [
          makeFinding({
            finding_fingerprint: null,
            severity: "WARNING",
            evidence_refs: [
              // Padded SHA must be rejected as INVALID_COMMIT
              {
                kind: "repository_file",
                label: "a.ts:1",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: ` ${SHA256_HEAD}\n`,
                repository_path: "src/a.ts",
                start_line: 1,
                end_line: 2,
              },
              // Missing commit_sha -> COMMIT_UNAVAILABLE
              {
                kind: "repository_file",
                label: "b.ts:1",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: null,
                repository_path: "src/b.ts",
                start_line: 1,
                end_line: 2,
              },
              // Path traversal -> INVALID_PATH
              {
                kind: "repository_file",
                label: "../secret.ts:1",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: SHA256_HEAD,
                repository_path: "../secret.ts",
                start_line: 1,
                end_line: 2,
              },
              // Trojan Source bidi control -> INVALID_PATH
              {
                kind: "repository_file",
                label: "bidi.ts:1",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: SHA256_HEAD,
                repository_path: "src/a\u202e.ts",
                start_line: 1,
                end_line: 2,
              },
              // C1 control character -> INVALID_PATH
              {
                kind: "repository_file",
                label: "c1.ts:1",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: SHA256_HEAD,
                repository_path: "src/a\u0085.ts",
                start_line: 1,
                end_line: 2,
              },
              // Colon in non-first segment -> INVALID_PATH
              {
                kind: "repository_file",
                label: "colon.ts:1",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: SHA256_HEAD,
                repository_path: "src/a:b.ts",
                start_line: 1,
                end_line: 2,
              },
              // Reversed line range -> INVALID_REGION (never repaired)
              {
                kind: "repository_file",
                label: "rev.ts:20-10",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: SHA256_HEAD,
                repository_path: "src/rev.ts",
                start_line: 20,
                end_line: 10,
              },
              // Missing start_line -> INVALID_REGION (no file-level fallback)
              {
                kind: "repository_file",
                label: "noline.ts",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: SHA256_HEAD,
                repository_path: "src/noline.ts",
                start_line: null,
                end_line: null,
              },
            ],
          }),
        ],
      }),
    ],
  });

  const result = renderReviewSarif(review).runs[0].results[0];
  assert.deepEqual(result.locations, []);
  assert.equal(result.relatedLocations, undefined);
  assert.equal(result.partialFingerprints, undefined);
  assert.equal(
    result.properties.locationStatus,
    "NO_VERIFIED_REVIEWED_LOCATION",
  );
  assert.deepEqual(
    result.properties.evidenceReferences.map((e) => e.locationStatus),
    [
      "INVALID_COMMIT",
      "COMMIT_UNAVAILABLE",
      "INVALID_PATH",
      "INVALID_PATH",
      "INVALID_PATH",
      "INVALID_PATH",
      "INVALID_REGION",
      "INVALID_REGION",
    ],
  );
});

test("escapes SARIF message placeholders and embedded links in findings and notifications", () => {
  const review = makeReview({
    assessments: [
      makeAssessment({
        environment_display_name: "prod [eu-{0}]\\1",
        status: "INCOMPLETE",
        incompleteness_kind: "WORLD_UNAVAILABLE",
        findings: [
          makeFinding({
            severity: "CRITICAL",
            claim: "Use {0} and [click](1) or C:\\temp",
            impact: "Brace } breaks placeholders",
          }),
        ],
      }),
    ],
  });

  const run = renderReviewSarif(review).runs[0];
  assert.equal(run.results[0].level, "error");
  assert.equal(
    run.results[0].message.text,
    "Use {{0}} and \\[click\\](1) or C:\\\\temp\n\nBrace }} breaks placeholders",
  );
  assert.equal(run.invocations[0].executionSuccessful, false);
  assert.equal(
    run.invocations[0].toolExecutionNotifications[0].message.text,
    "prod \\[eu-{{0}}\\]\\\\1: WORLD_UNAVAILABLE",
  );
});

test("marks running and incomplete reviews unsuccessful so empty results never read as finding-free", () => {
  const running = makeReview({
    status: "RUNNING",
    assessments: [],
    assessment_count: 1,
  });
  const runningRun = renderReviewSarif(running).runs[0];
  assert.equal(runningRun.invocations[0].executionSuccessful, false);
  assert.equal(runningRun.properties.outcome, null);
  assert.deepEqual(
    runningRun.invocations[0].toolExecutionNotifications.map(
      (n) => n.properties.reasonCode,
    ),
    ["REVIEW_IN_PROGRESS"],
  );

  const missingReceipt = makeReview({
    assessments: [
      makeAssessment({
        checks: { status: "READY", receipt_recorded: false, families: [] },
      }),
    ],
  });
  const gapRun = renderReviewSarif(missingReceipt).runs[0];
  assert.equal(gapRun.invocations[0].executionSuccessful, false);
  assert.equal(gapRun.properties.outcome, "INCOMPLETE");
  assert.deepEqual(
    gapRun.invocations[0].toolExecutionNotifications.map(
      (n) => n.properties.reasonCode,
    ),
    ["CHECK_RECEIPT_ABSENT", "REVIEW_RESULT_INCOMPLETE"],
  );
});

test("a SARIF export reads environment coverage as the wait does", async () => {
  const contract = JSON.parse(
    await readFile(
      new URL("./fixtures/review-outcomes.json", import.meta.url),
      "utf8",
    ),
  );
  const cases = contract.cases.filter(({ name }) =>
    /^environments?-/.test(name),
  );
  assert.ok(cases.some(({ outcome }) => outcome === "COMPLETED"));
  for (const { name, review, outcome, gaps } of cases) {
    const [run] = renderReviewSarif(review).runs;
    // A result needs a severity and a rule, so the export names what it
    // leaves out and is not the whole result.
    const found = review.investigation_findings ?? [];
    const [{ executionSuccessful, toolExecutionNotifications }] =
      run.invocations;
    assert.equal(run.properties.outcome, outcome, name);
    assert.equal(
      executionSuccessful,
      outcome === "COMPLETED" && found.length === 0,
      name,
    );
    assert.deepEqual(
      toolExecutionNotifications
        .filter(({ level }) => level === "warning")
        .map(({ properties }) => [
          properties.assessmentId,
          properties.reasonCode,
        ]),
      found.map(({ assessment_id }) => [
        assessment_id,
        "ENVIRONMENT_FINDING_NOT_EXPORTED",
      ]),
      name,
    );
    assert.deepEqual(
      run.properties.assessments
        .filter(({ gapReasons }) => gapReasons.length)
        .map(({ id, gapReasons }) => [id, gapReasons]),
      gaps
        .filter(({ assessment_id }) => assessment_id)
        .map(({ assessment_id, reason_codes }) => [
          assessment_id,
          reason_codes.toSorted(),
        ]),
      name,
    );
  }
});

test("supports CODE findings with CLI rule offsets and filters off-commit or withheld CODE assessments", () => {
  const reviewWithCode = makeReview({
    assessment_count: 0,
    assessments: [],
    code_assessment: {
      id: CODE_ASSESSMENT_ID,
      status: "COMPLETED",
      base_commit_sha: BASE_SHA,
      head_commit_sha: HEAD_SHA,
      findings: [
        makeFinding({
          id: "01944c2e-5b7f-7a10-8a11-000000000201",
          severity: "NOTE",
          risk_domain: "concurrency",
          lifecycle_state: "RESOLVED",
          claim: "Shared map updated without lock",
          impact: "Concurrent requests race",
          evidence_refs: [
            {
              kind: "repository_file",
              label: "src/cache.ts:12-18",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: HEAD_SHA,
              repository_path: "src/cache.ts",
              start_line: 12,
              end_line: 18,
            },
          ],
        }),
      ],
    },
  });

  const codeRun = renderReviewSarif(reviewWithCode).runs[0];
  assert.equal(codeRun.invocations[0].executionSuccessful, true);
  assert.equal(codeRun.tool.driver.rules.length, 18 + 29);
  assert.equal(codeRun.results.length, 1);
  assert.equal(codeRun.results[0].ruleId, "concurrency");
  assert.equal(codeRun.results[0].ruleIndex, 18 + 4);
  assert.equal(codeRun.results[0].level, "note");
  assert.equal(codeRun.results[0].properties.lane, "CODE");
  assert.equal("environment" in codeRun.results[0].properties, false);
  assert.equal(codeRun.results[0].properties.lifecycleState, "RESOLVED");
  assert.equal("suppressions" in codeRun.results[0], false);
  assert.match(codeRun.results[0].message.text, /^Code-only finding\n\n/);

  // Off-commit CODE assessment is excluded and reported as unavailable
  const offCommit = makeReview({
    assessment_count: 0,
    assessments: [],
    code_assessment: {
      id: CODE_ASSESSMENT_ID,
      status: "COMPLETED",
      base_commit_sha: BASE_SHA,
      head_commit_sha: OTHER_SHA,
      findings: [makeFinding({ risk_domain: "logic" })],
    },
  });
  const offRun = renderReviewSarif(offCommit).runs[0];
  assert.equal(offRun.results.length, 0);
  assert.equal(offRun.invocations[0].executionSuccessful, false);
  assert.equal(offRun.tool.driver.rules.length, 18);
  assert.ok(
    offRun.invocations[0].toolExecutionNotifications.some(
      (n) => n.properties.reasonCode === "CODE_ASSESSMENT_UNAVAILABLE",
    ),
  );

  // Withheld CODE assessment is excluded rather than exported
  const withheldCode = makeReview({
    assessment_count: 0,
    assessments: [],
    code_assessment: {
      id: CODE_ASSESSMENT_ID,
      status: "COMPLETED",
      base_commit_sha: BASE_SHA,
      head_commit_sha: HEAD_SHA,
      findings: [makeFinding({ risk_domain: "[withheld: environment value]" })],
    },
  });
  const withheldRun = renderReviewSarif(withheldCode).runs[0];
  assert.equal(withheldRun.results.length, 0);
  assert.equal(withheldRun.invocations[0].executionSuccessful, false);
});

test("refuses non-PULL_REQUEST reviews, missing heads, wrong review IDs, and unsupported severities or domains", () => {
  assert.throws(
    () =>
      renderReviewSarif(
        makeReview({ kind: "PATCH", head_commit_sha: SHA256_HEAD }),
      ),
    /SARIF export requires a retained pull-request review/,
  );
  assert.throws(
    () => renderReviewSarif(makeReview({ kind: undefined })),
    /SARIF export requires a retained pull-request review/,
  );
  assert.throws(
    () => renderReviewSarif(makeReview({ head_commit_sha: null })),
    /does not record a full commit SHA/,
  );
  assert.throws(
    () =>
      renderReviewSarif(makeReview(), {
        requestedReviewId: "01944c2e-5b7f-7a10-8a11-999999999999",
      }),
    /SARIF export refused/,
  );
  assert.throws(
    () =>
      renderReviewSarif(
        makeReview({
          assessments: [
            makeAssessment({
              findings: [makeFinding({ severity: "INFO" })],
            }),
          ],
        }),
      ),
    /unsupported severity INFO/,
  );
  assert.throws(
    () =>
      renderReviewSarif(
        makeReview({
          assessments: [
            makeAssessment({
              findings: [
                makeFinding({
                  risk_domain: "[withheld: environment value]",
                }),
              ],
            }),
          ],
        }),
      ),
    /unsupported risk domain/,
  );
  // Malformed assessments & gap fields are refused before outcome calculation
  assert.throws(
    () => renderReviewSarif(makeReview({ assessments: [null] })),
    /malformed assessment; SARIF export refused/,
  );
  assert.throws(
    () =>
      renderReviewSarif(
        makeReview({
          assessments: [makeAssessment({ reason_codes: "OUT_OF_CREDITS" })],
        }),
      ),
    /malformed assessment; SARIF export refused/,
  );
  assert.throws(
    () =>
      renderReviewSarif(
        makeReview({
          assessments: [makeAssessment({ reason_codes: [42] })],
        }),
      ),
    /malformed assessment; SARIF export refused/,
  );
  // Invalid runtime options are refused
  assert.throws(
    () => renderReviewSarif(makeReview(), { toolVersion: 123 }),
    /toolVersion must be a nonempty string/,
  );
  assert.throws(
    () => renderReviewSarif(makeReview(), { requestedReviewId: null }),
    /requestedReviewId must be a string/,
  );
  // Control / bidi characters are sanitized in refusal error messages
  assert.throws(
    () => renderReviewSarif(makeReview({ kind: "PATCH\x1b[2J\u202e" })),
    (err) =>
      err instanceof TypeError &&
      !err.message.includes("\x1b") &&
      !err.message.includes("\u202e") &&
      err.message.includes("\uFFFD"),
  );
});

test("handles mixed ENV+CODE reviews, non-UUID or malformed CODE degradation, terminal statuses, and lone surrogates", () => {
  // Mixed ENV (complete) + CODE (incomplete): outcome is COMPLETED (ENV precedence),
  // but executionSuccessful is false because the CODE notification is present.
  const mixed = makeReview({
    assessments: [
      makeAssessment({
        findings: [makeFinding({ risk_domain: "iam_permissions" })],
      }),
    ],
    code_assessment: {
      id: CODE_ASSESSMENT_ID,
      status: "INCOMPLETE",
      incompleteness_kind: "MODEL_BUDGET_EXHAUSTED",
      base_commit_sha: BASE_SHA,
      head_commit_sha: HEAD_SHA,
      findings: [
        makeFinding({
          id: "01944c2e-5b7f-7a10-8a11-000000000301",
          risk_domain: "logic",
          evidence_refs: [
            {
              kind: "repository_file",
              label: "surrogate.ts:1",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: HEAD_SHA,
              repository_path: "src/\uD800.ts",
              start_line: 1,
              end_line: 1,
            },
          ],
        }),
      ],
    },
  });
  const mixedRun = renderReviewSarif(mixed).runs[0];
  assert.equal(mixedRun.properties.outcome, "COMPLETED");
  assert.equal(mixedRun.invocations[0].executionSuccessful, false);
  assert.equal(mixedRun.results.length, 2);
  assert.equal(mixedRun.results[0].properties.lane, "CODE");
  assert.equal(mixedRun.results[1].properties.lane, "ENV");
  assert.deepEqual(mixedRun.results[0].locations, []);
  assert.equal(
    mixedRun.results[0].properties.evidenceReferences[0].locationStatus,
    "INVALID_PATH",
  );

  // Non-UUID code_assessment.id or malformed CODE finding degrades to CODE_ASSESSMENT_UNAVAILABLE
  // while still exporting valid ENV findings cleanly.
  for (const badCode of [
    {
      id: "unknown",
      status: "COMPLETED",
      base_commit_sha: BASE_SHA,
      head_commit_sha: HEAD_SHA,
      findings: [],
    },
    {
      id: CODE_ASSESSMENT_ID,
      status: "COMPLETED",
      base_commit_sha: BASE_SHA,
      head_commit_sha: HEAD_SHA,
      findings: [{}],
    },
  ]) {
    const run = renderReviewSarif(
      makeReview({
        assessments: [makeAssessment({ findings: [makeFinding()] })],
        code_assessment: badCode,
      }),
    ).runs[0];
    assert.equal(run.results.length, 1);
    assert.equal(run.results[0].properties.lane, "ENV");
    assert.equal("codeAssessment" in run.properties, false);
    assert.equal(run.invocations[0].executionSuccessful, false);
    assert.ok(
      run.invocations[0].toolExecutionNotifications.some(
        (n) => n.properties.reasonCode === "CODE_ASSESSMENT_UNAVAILABLE",
      ),
    );
  }

  // FAILED, STOPPED, SUPERSEDED, and unrecognized environment_coverage
  for (const [status, outcome, code] of [
    ["FAILED", "FAILED", "REVIEW_FAILED"],
    ["STOPPED", "STOPPED", "REVIEW_STOPPED"],
    ["SUPERSEDED", "STOPPED", "REVIEW_STOPPED"],
    ["MYSTERY", "INCOMPLETE", "REVIEW_RESULT_INCOMPLETE"],
  ]) {
    const run = renderReviewSarif(
      makeReview({
        status,
        environment_coverage: "UNRECOGNIZED",
        assessments: [],
        assessment_count: 0,
      }),
    ).runs[0];
    assert.equal(run.properties.outcome, outcome);
    assert.equal(run.properties.environmentCoverage, "UNKNOWN");
    assert.equal(run.invocations[0].executionSuccessful, false);
    assert.ok(
      run.invocations[0].toolExecutionNotifications.some(
        (n) => n.properties.reasonCode === code,
      ),
    );
  }
});
