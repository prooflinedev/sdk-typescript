import assert from "node:assert/strict";
import { test } from "node:test";

import { compareReviewFindings } from "../dist/index.js";
import outcomes from "./fixtures/review-outcomes.json" with { type: "json" };

function review(name = "review-completed") {
  const { review } = outcomes.cases.find((item) => item.name === name);
  return {
    ...structuredClone(review),
    repository_id: "ab000000-0000-7000-8000-000000000001",
    pull_request_number: 42,
  };
}

function mixed() {
  const run = review();
  run.code_assessment = review("code-only-completed").code_assessment;
  return run;
}

test("a completed environment cannot stand in for unfinished code", () => {
  const before = mixed();
  before.code_assessment.findings.push({ finding_fingerprint: "missing" });
  const after = review("complete-environment-with-partial-code");
  assert.throws(() => compareReviewFindings(before, after), /after.*code/);
  after.code_assessment.status = "RUNNING";
  assert.throws(() => compareReviewFindings(after, before), /before.*code/);
});

test("completed assessments can have no deterministic check receipt", () => {
  const after = review();
  after.assessments[0].checks = {
    receipt_recorded: false,
    status: "NOT_ATTEMPTED",
    families: [],
  };
  after.assessments[0].findings.push({ finding_fingerprint: "first" });
  const result = compareReviewFindings(review("absent-check-receipt"), after);
  assert.equal(result.afterOnly[0].fingerprint, "first");
});

test("rejects unfinished or inconsistent records on either side", () => {
  for (const name of [
    "review-running",
    "review-incomplete",
    "assessment-running",
    "assessment-incomplete",
    "assessment-kind",
    "unresolved-check-receipt",
    "check-gating-unresolved",
    "evidence-gap",
    "assessment-count-2",
    "code-missing",
    "code-completed-with-reason",
    "code-other-head",
    "code-other-base",
    "code-withheld",
    "code-evidence-gap",
  ]) {
    const run = review(name);
    assert.throws(() => compareReviewFindings(run, run), /before/, name);
    const other = review(
      run.code_assessment ? "code-only-completed" : "review-completed",
    );
    assert.throws(() => compareReviewFindings(other, run), /after/, name);
  }
});

test("requires a numbered pull or merge request in the same repository", () => {
  const before = review();
  for (const change of [
    { repository_id: undefined },
    { repository_id: null },
    { repository_id: " " },
    { repository_id: "ab000000-0000-7000-8000-000000000002" },
    { pull_request_number: null },
    { pull_request_number: 0 },
    { pull_request_number: 43 },
    { kind: "PATCH" },
  ]) {
    const after = { ...before, ...change };
    assert.throws(() => compareReviewFindings(before, after), TypeError);
    assert.throws(() => compareReviewFindings(after, before), TypeError);
  }
  assert.throws(
    () =>
      compareReviewFindings(
        { ...before, repository_id: null },
        { ...before, repository_id: null },
      ),
    /repository_id/,
  );
});

test("matches only retained fingerprints and preserves each source", () => {
  const before = mixed();
  const after = mixed();
  after.repository_id = after.repository_id.toUpperCase();
  after.head_commit_sha = "c".repeat(40);
  after.code_assessment.head_commit_sha = after.head_commit_sha;
  const shared = { finding_fingerprint: "same" };
  const unknown = { id: "one", claim: "Same words" };
  before.code_assessment.findings = [
    shared,
    { finding_fingerprint: "old" },
    unknown,
  ];
  before.assessments[0].findings = [{ ...shared }];
  after.assessments[0].findings = [
    { finding_fingerprint: "new" },
    { ...shared },
    { ...unknown, finding_fingerprint: null },
    { ...unknown, finding_fingerprint: "" },
  ];
  const snapshot = structuredClone([before, after]);
  const result = compareReviewFindings(before, after);
  assert.deepEqual([before, after], snapshot);
  assert.equal(result.both.length, 1);
  const pair = result.both[0];
  assert.equal(pair.before.occurrences[0].finding, shared);
  assert.equal(pair.before.occurrences[1].source.kind, "environment");
  assert.equal(pair.after.occurrences.length, 1);
  assert.equal(pair.after.fingerprint, "same");
  assert.deepEqual(
    result.beforeOnly.map((g) => g.fingerprint),
    ["old"],
  );
  assert.deepEqual(
    result.afterOnly.map((g) => g.fingerprint),
    ["new"],
  );
  assert.equal(result.unmatchable.before[0].occurrences[0].finding, unknown);
  assert.equal(result.unmatchable.after.length, 2);
});

test("compares code-only runs but rejects changed assessment scope", () => {
  const code = review("code-only-completed");
  assert.deepEqual(compareReviewFindings(code, code).both, []);
  assert.throws(() => compareReviewFindings(code, mixed()), /scope/);
  assert.throws(() => compareReviewFindings(review(), mixed()), /scope/);
  const other = review();
  other.assessments[0].environment_display_name = "staging";
  assert.throws(() => compareReviewFindings(review(), other), /scope/);
  const changed = review();
  changed.assessments[0].domains.push({
    domain: "configuration",
    status: "CONSIDERED",
    reason: "changed",
  });
  assert.throws(() => compareReviewFindings(review(), changed), /scope/);
});

test("checks every environment regardless of order or assessment ID", () => {
  const before = review();
  before.assessment_count = 2;
  before.assessments.push({
    ...before.assessments[0],
    id: "staging-1",
    environment_display_name: "staging",
  });
  const after = structuredClone(before);
  after.assessments.reverse();
  after.assessments[0].id = "staging-2";
  assert.deepEqual(compareReviewFindings(before, after).afterOnly, []);
  after.assessments[1].status = "INCOMPLETE";
  assert.throws(
    () => compareReviewFindings(before, after),
    /after.*environment/,
  );
});

test("an identical display name cannot mask a different environment key", () => {
  const before = review();
  before.environments = [
    {
      state: "CHECKED",
      environment_external_key: "prod-1",
      environment_display_name: "production",
    },
  ];
  const after = structuredClone(before);
  after.environments[0].environment_external_key = "prod-2";
  assert.throws(() => compareReviewFindings(before, after), /scope/);
  after.environment_coverage = "UNKNOWN";
  assert.throws(() => compareReviewFindings(before, after), /after.*coverage/);
});

test("never compares an external key to a legacy display name", () => {
  const older = review();
  const newer = review();
  newer.assessments[0].environment_display_name = "staging";
  newer.environment_display_names = ["staging"];
  newer.environments = [
    {
      state: "CHECKED",
      environment_external_key: "name:production",
      environment_display_name: "staging",
    },
  ];
  assert.throws(() => compareReviewFindings(older, newer), /scope/);
  assert.throws(() => compareReviewFindings(newer, older), /scope/);
});

test("rejects incremental refreshes and changes in review depth", () => {
  const before = mixed();
  before.review_posture = "STANDARD";
  const after = mixed();
  after.review_posture = "DEEP";
  assert.throws(() => compareReviewFindings(before, after), /scope/);
  after.review_posture = "STANDARD";
  after.refresh = { mode: "INCREMENTAL" };
  assert.throws(
    () => compareReviewFindings(before, after),
    /after.*full change/,
  );
});

test("an unqualified completion cannot establish coverage", () => {
  const before = review();
  before.environments = [
    {
      state: "CHECKED",
      environment_external_key: "prod",
      environment_display_name: "production",
    },
  ];
  const after = structuredClone(before);
  after.environments[0].unqualified_completion = true;
  assert.throws(() => compareReviewFindings(before, after), /after.*coverage/);
});

function codeWithLinkedEnvironment(reason) {
  const run = review("code-only-completed");
  run.environment_coverage = "NOT_CHECKED";
  run.environments = [
    {
      environment_display_name: "production",
      environment_external_key: "prod",
      state: "NOT_CHECKED",
      reason,
    },
  ];
  return run;
}

test("compares code findings when a linked environment is outside PR coverage", () => {
  const before = codeWithLinkedEnvironment("NOT_COVERED");
  const after = codeWithLinkedEnvironment("NOT_COVERED");
  before.code_assessment.findings = [{ finding_fingerprint: "retry" }];
  after.code_assessment.findings = [{ finding_fingerprint: "retry" }];
  const result = compareReviewFindings(before, after);
  assert.equal(result.both.length, 1);
  assert.equal(result.both[0].after.fingerprint, "retry");

  const checked = mixed();
  checked.environments = [
    { ...after.environments[0], state: "CHECKED", reason: null },
  ];
  assert.throws(() => compareReviewFindings(before, checked), /scope/);
  after.code_assessment.status = "INCOMPLETE";
  assert.throws(() => compareReviewFindings(before, after), /after.*code/);
});

test("refuses unfinished, refused and unexplained environment checks", () => {
  const before = codeWithLinkedEnvironment("NOT_COVERED");
  for (const reason of ["UNFINISHED", "READS_REFUSED", "ENDED", null]) {
    const after = codeWithLinkedEnvironment(reason);
    assert.throws(
      () => compareReviewFindings(before, after),
      /after.*coverage/,
    );
  }
});

test("unknown coverage blocks comparison even with zero environment assessments", () => {
  const complete = review("code-only-completed");
  for (const run of [
    review("code-only-completed"),
    codeWithLinkedEnvironment("NOT_COVERED"),
  ]) {
    run.environment_coverage = "UNKNOWN";
    assert.throws(
      () => compareReviewFindings(run, complete),
      /before.*coverage/,
    );
    assert.throws(
      () => compareReviewFindings(complete, run),
      /after.*coverage/,
    );
  }
});
