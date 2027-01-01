import assert from "node:assert/strict";
import { test } from "node:test";

import { CiFailureSummaryStatus, getCiFailureSummary } from "../dist/index.js";

const REVIEWED_SHA = "a".repeat(40);
const CURRENT_SHA = "b".repeat(40);
const OBSERVED_AT = "2026-09-15T10:00:00Z";

function reviewWithObservation(overrides = {}) {
  return {
    head_commit_sha: REVIEWED_SHA,
    open_items_observation: {
      accepted_risk_count: 0,
      current_head_sha: REVIEWED_SHA,
      environments: [],
      evaluated_scope_known: true,
      head_state: "CURRENT",
      is_latest_review: true,
      latest_review_head_sha: REVIEWED_SHA,
      latest_review_head_state: "CURRENT",
      observed_at: OBSERVED_AT,
      open_findings: {
        serious: 0,
        warning: 0,
      },
      review_status: "COMPLETED",
      reviewed_head_sha: REVIEWED_SHA,
      threads: {
        observed_at: OBSERVED_AT,
        status: "KNOWN",
        unresolved_count: 0,
      },
      ...overrides,
    },
  };
}

const failureLines = [
  {
    job_name: "Integration tests",
    failed_step: "Run fixture suite",
    run_attempt: 3,
    timed_out: false,
    attribution: "PRE_EXISTING_ON_BASE",
  },
  {
    job_name: "<withheld>",
    failed_step: null,
    run_attempt: 1,
    timed_out: true,
    attribution: "UNKNOWN",
    undiagnosed: "LOG_NOT_ADMITTED",
  },
];

test("reports absent and null observations as unavailable", () => {
  const expected = {
    status: CiFailureSummaryStatus.Unavailable,
  };

  assert.deepEqual(getCiFailureSummary({}), expected);
  assert.deepEqual(
    getCiFailureSummary({
      open_items_observation: null,
    }),
    expected,
  );
});

test("reports an empty observation with its reviewed head", () => {
  const expected = {
    status: CiFailureSummaryStatus.Empty,
    failures: [],
    failuresOmitted: 0,
    runsPending: 0,
    runsUnfinished: 0,
    reviewedHeadSha: REVIEWED_SHA,
    headState: "CURRENT",
  };

  assert.deepEqual(getCiFailureSummary(reviewWithObservation()), expected);
  assert.deepEqual(
    getCiFailureSummary(
      reviewWithObservation({
        ci_failures: [],
        ci_failures_omitted: 0,
        ci_runs_pending: 0,
        ci_runs_unfinished: 0,
      }),
    ),
    expected,
  );
});

test("preserves recorded failure lines and the outdated reviewed head", () => {
  const summary = getCiFailureSummary(
    reviewWithObservation({
      ci_failures: structuredClone(failureLines),
      current_head_sha: CURRENT_SHA,
      head_state: "OUTDATED",
      is_latest_review: false,
      latest_review_head_sha: CURRENT_SHA,
    }),
  );

  assert.deepEqual(summary, {
    status: CiFailureSummaryStatus.Observed,
    failures: failureLines,
    failuresOmitted: 0,
    runsPending: 0,
    runsUnfinished: 0,
    reviewedHeadSha: REVIEWED_SHA,
    headState: "OUTDATED",
  });
});

test("reports omitted jobs or unresolved run diagnoses as incomplete", () => {
  const counterPairs = [
    ["ci_failures_omitted", "failuresOmitted"],
    ["ci_runs_pending", "runsPending"],
    ["ci_runs_unfinished", "runsUnfinished"],
  ];

  for (const [observationField, summaryField] of counterPairs) {
    const summary = getCiFailureSummary(
      reviewWithObservation({
        [observationField]: 2,
      }),
    );

    assert.equal(summary.status, CiFailureSummaryStatus.Incomplete);
    assert.deepEqual(summary.failures, []);
    assert.equal(summary[summaryField], 2);
  }
});

test("preserves recorded failures and separate counters in an incomplete observation", () => {
  const summary = getCiFailureSummary(
    reviewWithObservation({
      ci_failures: structuredClone(failureLines),
      ci_failures_omitted: 4,
      ci_runs_pending: 2,
      ci_runs_unfinished: 1,
      current_head_sha: null,
      head_state: "UNKNOWN",
      latest_review_head_state: "UNKNOWN",
      reviewed_head_sha: null,
    }),
  );

  assert.deepEqual(summary, {
    status: CiFailureSummaryStatus.Incomplete,
    failures: failureLines,
    failuresOmitted: 4,
    runsPending: 2,
    runsUnfinished: 1,
    reviewedHeadSha: null,
    headState: "UNKNOWN",
  });
});
