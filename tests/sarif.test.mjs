import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ProoflineError, reviewSarif } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const assessmentId = "00000000-0000-7000-8000-000000000003";
const codeId = "00000000-0000-7000-8000-000000000004";
const findingId = "00000000-0000-7000-8000-000000000005";
const headSha = "A".repeat(40);
const baseSha = "b".repeat(40);

function baseReview(overrides = {}) {
  return {
    id: reviewId,
    public_key: "review-sarif",
    kind: "PULL_REQUEST",
    status: "COMPLETED",
    assessment_count: 1,
    environment_display_names: ["production"],
    finding_count: 0,
    trigger_origin: "MANUAL",
    publication: "PUBLISHED",
    created_at: "2026-10-01T00:00:00Z",
    stoppable: false,
    related_reviews: [],
    subjects: [],
    repository_full_name: "acme/service",
    pull_request_number: 42,
    run_number: 3,
    head_commit_sha: headSha,
    base_commit_sha: baseSha,
    assessments: [
      {
        id: assessmentId,
        environment_display_name: "production",
        status: "COMPLETED",
        domains: [],
        findings: [],
        release_evidence_gap: null,
        checks: { receipt_recorded: true, status: "READY", families: [] },
      },
    ],
    actions: {
      promote_findings: false,
      rerun: false,
      publish: false,
      stop: false,
      validate_findings: false,
    },
    ...overrides,
  };
}

function makeOutcome(review = baseReview(), status = "COMPLETED", gaps = []) {
  return {
    status,
    reviewUrl: `https://proofline.sh/orgs/by-id/${orgId}/reviews/${reviewId}`,
    review,
    gaps,
    reason: null,
  };
}

test("reviewSarif projects ENV findings, verified deduplicated locations, and escaped literal text", () => {
  const outcome = makeOutcome(
    baseReview({
      finding_count: 1,
      assessments: [
        {
          id: assessmentId,
          environment_display_name: "production",
          status: "COMPLETED",
          domains: [],
          release_evidence_gap: null,
          checks: { receipt_recorded: true, status: "READY", families: [] },
          findings: [
            {
              id: findingId,
              severity: "SERIOUS",
              risk_domain: "network_reachability",
              claim: "Missing {timeout} in [pool]\\cfg",
              impact: "Workers hang indefinitely.",
              remediation: "Set connect_timeout_ms.",
              finding_fingerprint: "fp-env-1",
              lifecycle_state: "NEW",
              symbols: [],
              rule_refs: [],
              comment_reactions: [],
              evidence_refs: [
                {
                  kind: "repository_file",
                  label: "primary",
                  provenance_status: "VERIFIED_REPOSITORY_READ",
                  commit_sha: headSha.toLowerCase(),
                  repository_path: "src/space file.ts",
                  start_line: 10,
                  end_line: 15,
                },
                {
                  kind: "repository_file",
                  label: "duplicate",
                  provenance_status: "VERIFIED_REPOSITORY_READ",
                  commit_sha: headSha,
                  repository_path: "src/space file.ts",
                  start_line: 10,
                  end_line: 15,
                },
                {
                  kind: "repository_file",
                  label: "secondary",
                  provenance_status: "VERIFIED_REPOSITORY_READ",
                  commit_sha: headSha,
                  repository_path: "src/other.ts",
                  start_line: 3,
                  end_line: null,
                },
                {
                  kind: "repository_file",
                  label: "wrong-commit",
                  provenance_status: "VERIFIED_REPOSITORY_READ",
                  commit_sha: baseSha,
                  repository_path: "src/stale.ts",
                  start_line: 1,
                },
                {
                  kind: "repository_file",
                  label: "traversal",
                  provenance_status: "VERIFIED_REPOSITORY_READ",
                  commit_sha: headSha,
                  repository_path: "../etc/passwd",
                  start_line: 1,
                },
                {
                  kind: "companion_repository_file",
                  label: "companion",
                  provenance_status: "VERIFIED_REPOSITORY_READ",
                  commit_sha: headSha,
                  companion_repository: "acme/infra",
                  repository_path: "main.tf",
                  start_line: 2,
                },
              ],
            },
          ],
        },
      ],
    }),
  );

  const sarif = reviewSarif(outcome, orgId);
  assert.equal(sarif.version, "2.1.0");
  assert.equal(
    sarif.$schema,
    "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
  );
  const run = sarif.runs[0];
  assert.equal(run.tool.driver.name, "Proofline");
  assert.equal(run.tool.driver.rules.length, 18);
  assert.equal(run.invocations[0].executionSuccessful, true);
  assert.deepEqual(run.invocations[0].toolExecutionNotifications, []);

  assert.equal(run.results.length, 1);
  const res = run.results[0];
  assert.equal(res.ruleId, "network_reachability");
  assert.equal(res.ruleIndex, 3);
  assert.equal(res.level, "error");
  assert.equal(
    res.message.text,
    "Missing {{timeout}} in \\[pool\\]\\\\cfg\n\nWorkers hang indefinitely.",
  );
  assert.deepEqual(res.partialFingerprints, {
    "prooflineFinding/v1": "fp-env-1",
  });
  assert.equal(res.locations.length, 1);
  assert.equal(
    res.locations[0].physicalLocation.artifactLocation.uri,
    "src/space%20file.ts",
  );
  assert.equal(res.locations[0].physicalLocation.region.endLine, 15);
  assert.equal(res.relatedLocations?.length, 1);
  assert.equal(
    res.relatedLocations?.[0].physicalLocation.artifactLocation.uri,
    "src/other.ts",
  );
  assert.equal(res.properties.locationStatus, "LOCATED");
  assert.equal(
    res.properties.evidenceReferences.map((e) => e.locationStatus).join(","),
    "LOCATED,LOCATED,LOCATED,DIFFERENT_COMMIT,INVALID_PATH,COMPANION_REPOSITORY",
  );
  assert.equal(run.properties.headCommitSha, headSha.toLowerCase());
});

test("reviewSarif emits CODE findings with domain offset and records execution notifications when incomplete", () => {
  const outcome = makeOutcome(
    baseReview({
      status: "COMPLETED",
      assessment_count: 0,
      assessments: [],
      code_assessment: {
        id: codeId,
        status: "INCOMPLETE",
        incompleteness_kind: "HYPOTHESES_UNRESOLVED",
        head_commit_sha: headSha.toLowerCase(),
        base_commit_sha: baseSha,
        findings: [
          {
            id: findingId,
            severity: "WARNING",
            risk_domain: "error_handling",
            claim: "Swallowed cancellation error.",
            impact: "Caller hangs on shutdown.",
            lifecycle_state: "NEW",
            symbols: [],
            rule_refs: [],
            comment_reactions: [],
            evidence_refs: [
              {
                kind: "workflow_run",
                label: "CI",
                provenance_status: "PROVIDER_REFERENCE",
              },
            ],
          },
        ],
      },
    }),
    "INCOMPLETE",
  );

  const sarif = reviewSarif(outcome, orgId);
  const run = sarif.runs[0];
  assert.equal(run.tool.driver.rules.length, 38);
  assert.equal(run.invocations[0].executionSuccessful, false);
  assert.deepEqual(
    run.invocations[0].toolExecutionNotifications.map(
      (n) => n.properties.reasonCode,
    ),
    ["HYPOTHESES_UNRESOLVED", "REVIEW_RESULT_INCOMPLETE"],
  );
  assert.equal(run.results.length, 1);
  const res = run.results[0];
  assert.equal(res.ruleId, "error_handling");
  assert.equal(res.ruleIndex, 20);
  assert.equal(res.level, "warning");
  assert.ok(res.message.text.startsWith("Code-only finding\n\n"));
  assert.equal(res.properties.lane, "CODE");
  assert.equal(res.properties.locationStatus, "NO_VERIFIED_REVIEWED_LOCATION");
  assert.equal(
    res.properties.evidenceReferences[0].locationStatus,
    "NON_CODE_REFERENCE",
  );
});

test("reviewSarif refuses missing reviews, non-PR reviews, missing head SHAs, withheld findings, and unknown schemas", () => {
  assert.throws(
    () => reviewSarif(makeOutcome(null), orgId),
    (err) =>
      err instanceof ProoflineError &&
      err.type === "urn:proofline:sdk:sarif-refused",
  );
  assert.throws(
    () => reviewSarif(makeOutcome(baseReview({ kind: "DEPLOYMENT" })), orgId),
    (err) =>
      err instanceof ProoflineError &&
      err.type === "urn:proofline:sdk:sarif-refused",
  );
  assert.throws(
    () =>
      reviewSarif(makeOutcome(baseReview({ head_commit_sha: "main" })), orgId),
    (err) =>
      err instanceof ProoflineError &&
      err.type === "urn:proofline:sdk:sarif-refused",
  );
  assert.throws(
    () =>
      reviewSarif(makeOutcome(baseReview()), orgId, {
        reviewId: "00000000-0000-7000-8000-000000009999",
      }),
    (err) =>
      err instanceof ProoflineError &&
      err.type === "urn:proofline:sdk:sarif-refused",
  );

  // Unknown or withheld ENV finding domain must be refused rather than silently omitted.
  assert.throws(
    () =>
      reviewSarif(
        makeOutcome(
          baseReview({
            assessments: [
              {
                id: assessmentId,
                environment_display_name: "prod",
                status: "COMPLETED",
                domains: [],
                checks: {
                  receipt_recorded: true,
                  status: "READY",
                  families: [],
                },
                findings: [
                  {
                    id: findingId,
                    severity: "SERIOUS",
                    risk_domain: "[withheld: environment value]",
                    claim: "Withheld",
                    impact: "Withheld",
                    lifecycle_state: "NEW",
                    symbols: [],
                    rule_refs: [],
                    comment_reactions: [],
                    evidence_refs: [],
                  },
                ],
              },
            ],
          }),
        ),
        orgId,
      ),
    (err) =>
      err instanceof ProoflineError &&
      err.type === "urn:proofline:sdk:sarif-refused",
  );
});

test("reviewSarif public types compile cleanly under strict consumer settings", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "sdk-sarif-types-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const fixture = join(work, "consumer.mts");
  await writeFile(
    fixture,
    `
import { reviewSarif, type ReviewOutcome, type SarifLog } from ${JSON.stringify(entry)};
export function exportReport(outcome: ReviewOutcome, organizationId: string): SarifLog {
  return reviewSarif(outcome, organizationId);
}
`,
  );
  execFileSync(process.execPath, [
    fileURLToPath(
      new URL("../node_modules/typescript/lib/tsc.js", import.meta.url),
    ),
    "--noEmit",
    "--strict",
    "--exactOptionalPropertyTypes",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    fixture,
  ]);
});
