import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import {
  ProoflineClient,
  ProoflineError,
  readReviewMergeGate,
} from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const gateId = "00000000-0000-7000-8000-000000000009";
const headSha = "a".repeat(40);
const otherSha = "b".repeat(40);
const token = "plp_customer_canary_3331";

async function server(t, handler) {
  const http = createServer(handler);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        http.close(resolve);
        http.closeAllConnections();
      }),
  );
  return `http://127.0.0.1:${http.address().port}`;
}

function makeReview(mergeGate) {
  return {
    id: reviewId,
    public_key: "review-3331",
    kind: "PULL_REQUEST",
    status: "COMPLETED",
    assessment_count: 1,
    environment_display_names: ["production"],
    finding_count: 0,
    trigger_origin: "MANUAL",
    publication: "WITHHELD",
    created_at: "2026-10-01T12:00:00Z",
    stoppable: false,
    related_reviews: [],
    subjects: [],
    assessments: [
      {
        id: "00000000-0000-7000-8000-000000000003",
        environment_id: "00000000-0000-7000-8000-000000000004",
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
    ...(mergeGate === undefined ? {} : { merge_gate: mergeGate }),
  };
}

function makeGate(overrides = {}) {
  return {
    id: gateId,
    pull_request_number: 42,
    head_sha: headSha,
    status: "ALLOWED",
    decision: "ALLOW",
    policy_version: "v1",
    blocking_severity: "SERIOUS",
    severity_applied: "SERIOUS",
    assessment_count: 1,
    finding_count: 0,
    coverage_digest: "sha256:abc",
    reason_code: "NO_BLOCKING_FINDINGS",
    review_id: reviewId,
    decided_at: "2026-10-01T12:05:00Z",
    bypassed_at: null,
    merge_commit_sha: null,
    merged_pull_request_number: null,
    merged_by_github_user_id: null,
    merged_by_login: null,
    merged_by_name: null,
    ...overrides,
  };
}

test("readReviewMergeGate handles unavailable outcomes and unconfigured reviews", () => {
  const unavailable = readReviewMergeGate({
    status: "TIMED_OUT",
    reviewUrl: `https://proofline.sh/orgs/by-id/${orgId}/reviews/${reviewId}`,
    review: null,
    gaps: [],
    reason: "the review did not finish before timeoutMs",
  });
  assert.equal(unavailable.status, "UNAVAILABLE");
  assert.equal(unavailable.decision, null);
  assert.equal(unavailable.raw, null);

  for (const mergeGate of [undefined, null]) {
    const unconfigured = readReviewMergeGate(makeReview(mergeGate));
    assert.equal(unconfigured.status, "NOT_CONFIGURED");
    assert.equal(unconfigured.decision, null);
    assert.equal(unconfigured.gateId, null);
    assert.equal(unconfigured.bypass, null);
  }
});

test("readReviewMergeGate normalizes every documented GateStatus and Outcome", () => {
  const cases = [
    {
      name: "REQUESTED",
      gate: makeGate({
        status: "REQUESTED",
        decision: null,
        assessment_count: null,
        finding_count: null,
        decided_at: null,
        reason_code: null,
        severity_applied: null,
        coverage_digest: null,
      }),
      expectedDecision: null,
      hasBypass: false,
    },
    {
      name: "EVALUATING",
      gate: makeGate({
        status: "EVALUATING",
        decision: null,
        assessment_count: null,
        finding_count: null,
        decided_at: null,
      }),
      expectedDecision: null,
      hasBypass: false,
    },
    {
      name: "ALLOWED",
      gate: makeGate({
        status: "ALLOWED",
        decision: "ALLOW",
        finding_count: 0,
      }),
      expectedDecision: "ALLOW",
      hasBypass: false,
    },
    {
      name: "BLOCKED",
      gate: makeGate({
        status: "BLOCKED",
        decision: "BLOCK",
        blocking_severity: "SERIOUS",
        severity_applied: "WARNING",
        finding_count: 2,
        reason_code: "BLOCKING_FINDINGS",
      }),
      expectedDecision: "BLOCK",
      hasBypass: false,
    },
    {
      name: "BYPASSED",
      gate: makeGate({
        status: "BYPASSED",
        decision: "BLOCK",
        finding_count: 1,
        bypassed_at: "2026-10-01T12:10:00Z",
        merge_commit_sha: "c".repeat(40),
        merged_pull_request_number: 43,
        merged_by_github_user_id: 98765,
        merged_by_login: "octocat",
        merged_by_name: "The Octocat",
      }),
      expectedDecision: "BLOCK",
      hasBypass: true,
    },
    {
      name: "SUPERSEDED",
      gate: makeGate({
        status: "SUPERSEDED",
        decision: "ALLOW",
      }),
      expectedDecision: "ALLOW",
      hasBypass: false,
    },
  ];

  for (const entry of cases) {
    const result = readReviewMergeGate(makeReview(entry.gate));
    assert.equal(result.status, entry.name);
    assert.equal(result.decision, entry.expectedDecision);
    assert.equal(result.gateId, gateId);
    assert.equal(result.pullRequestNumber, 42);
    assert.equal(result.headSha, headSha);
    assert.equal(result.policyVersion, "v1");
    assert.equal(result.blockingSeverity, entry.gate.blocking_severity);
    assert.equal(result.severityApplied, entry.gate.severity_applied ?? null);
    assert.equal(result.findingCount, entry.gate.finding_count ?? null);
    assert.equal(result.assessmentCount, entry.gate.assessment_count ?? null);
    if (entry.hasBypass) {
      assert.deepEqual(result.bypass, {
        bypassedAt: "2026-10-01T12:10:00Z",
        mergeCommitSha: "c".repeat(40),
        mergedPullRequestNumber: 43,
        mergedByGithubUserId: 98765,
        mergedByLogin: "octocat",
        mergedByName: "The Octocat",
      });
    } else {
      assert.equal(result.bypass, null);
    }
  }
});

test("readReviewMergeGate enforces headSha pinning case-insensitively", () => {
  const review = makeReview(makeGate({ status: "ALLOWED", decision: "ALLOW" }));

  const matched = readReviewMergeGate(review, {
    headSha: headSha.toUpperCase(),
  });
  assert.equal(matched.status, "ALLOWED");
  assert.equal(matched.decision, "ALLOW");

  const mismatched = readReviewMergeGate(review, { headSha: otherSha });
  assert.equal(mismatched.status, "HEAD_MISMATCH");
  assert.equal(mismatched.decision, null);
  assert.equal(mismatched.headSha, headSha);
  assert.equal(mismatched.raw?.status, "ALLOWED");

  for (const badSha of ["", "abc123", "g".repeat(40), "a".repeat(39)]) {
    assert.throws(
      () => readReviewMergeGate(review, { headSha: badSha }),
      (err) => err instanceof TypeError,
    );
  }
});

test("readReviewMergeGate rejects malformed or contradictory gate payloads", () => {
  const malformedGates = [
    "not-an-object",
    [],
    makeGate({ id: "" }),
    makeGate({ pull_request_number: 0 }),
    makeGate({ pull_request_number: 1.5 }),
    makeGate({ status: "UNKNOWN_GATE_STATUS" }),
    makeGate({ decision: "MAYBE" }),
    makeGate({ status: "ALLOWED", decision: "BLOCK" }),
    makeGate({ status: "ALLOWED", decision: null }),
    makeGate({ status: "BLOCKED", decision: "ALLOW" }),
    makeGate({ status: "BLOCKED", decision: null }),
    makeGate({ finding_count: -1 }),
    makeGate({ assessment_count: "1" }),
    makeGate({ severity_applied: 123 }),
  ];

  for (const gate of malformedGates) {
    assert.throws(
      () => readReviewMergeGate(makeReview(gate)),
      (err) =>
        err instanceof ProoflineError &&
        err.type === "urn:proofline:sdk:invalid-response",
    );
  }
});

test("readReviewMergeGate evaluates reviews returned by waitForReview and getReview", async (t) => {
  const baseUrl = await server(t, (request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify(
        makeReview(
          makeGate({
            status: "BLOCKED",
            decision: "BLOCK",
            finding_count: 1,
            reason_code: "BLOCKING_FINDINGS",
          }),
        ),
      ),
    );
  });

  const client = new ProoflineClient({ baseUrl, token });
  const outcome = await client.waitForReview(orgId, reviewId, {
    timeoutMs: 5_000,
  });
  const fromOutcome = readReviewMergeGate(outcome, { headSha });
  assert.equal(fromOutcome.status, "BLOCKED");
  assert.equal(fromOutcome.decision, "BLOCK");
  assert.equal(fromOutcome.findingCount, 1);

  const fetched = await client.getReview({
    path: { org_id: orgId, review_id: reviewId },
  });
  const fromReview = readReviewMergeGate(fetched, { headSha });
  assert.equal(fromReview.status, "BLOCKED");
  assert.equal(fromReview.reasonCode, "BLOCKING_FINDINGS");
});
