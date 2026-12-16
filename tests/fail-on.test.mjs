import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { evaluateFailOn } from "../dist/index.js";

const reviewId = "00000000-0000-7000-8000-000000000002";
const assessmentId = "00000000-0000-7000-8000-000000000003";
const findingId = "00000000-0000-7000-8000-000000000005";

const REASONS = {
  THRESHOLD_REACHED:
    "the review has an open finding at or above the fail-on severity",
  THRESHOLD_NOT_REACHED:
    "the review completed and no finding that fail-on counts reached the fail-on severity",
  NOT_COMPLETE:
    "the review did not complete, so its findings are not its whole result",
  AUDIT:
    "a whole-repository review keeps its findings in its report, so fail-on does not measure it",
  NO_READ:
    "no read of the review answered before timeoutMs, so fail-on could not be measured",
  TIMED_OUT_READ:
    "the review had not finished when timeoutMs passed, so its findings are not its whole result",
  NO_COUNTS:
    "the completed review has no open_items counts, so fail-on could not be measured",
  UNREADABLE:
    "the review's findings could not be read, so fail-on could not be measured",
};

function assessment(status = "COMPLETED", findings = []) {
  return {
    id: assessmentId,
    environment_display_name: "production",
    status,
    domains: [],
    findings,
    release_evidence_gap: null,
    checks: { receipt_recorded: true, status: "READY", families: [] },
  };
}

function review(status = "COMPLETED", assessments = [assessment()]) {
  return {
    id: reviewId,
    public_key: "review-3331",
    kind: "PULL_REQUEST",
    status,
    assessment_count: assessments.length,
    environment_display_names: ["production"],
    finding_count: 0,
    trigger_origin: "MANUAL",
    publication: "WITHHELD",
    created_at: "2026-09-30T12:00:00Z",
    stoppable: false,
    related_reviews: [],
    subjects: [],
    assessments,
    actions: {
      promote_findings: false,
      rerun: false,
      publish: false,
      stop: false,
      validate_findings: false,
    },
  };
}

function finding(severity, lifecycle_state, extra = {}) {
  return {
    id: findingId,
    severity,
    risk_domain: "logic",
    claim: "A synthetic finding.",
    impact: "A synthetic consequence.",
    lifecycle_state,
    evidence_refs: [],
    symbols: [],
    rule_refs: [],
    comment_reactions: [],
    ...extra,
  };
}

function counts(open_findings, serious_findings) {
  return {
    open_findings,
    serious_findings,
    accepted_risks: 0,
    not_assessed: [],
  };
}

function prReview(openItems, changes = {}) {
  return { ...review(), open_items: openItems, ...changes };
}

function outcomeOf(reviewValue, status = "COMPLETED") {
  return {
    status,
    reviewUrl: "https://proofline.test/r",
    review: reviewValue,
    gaps: [],
    reason: null,
  };
}

function expect(verdict, exitCode, reason) {
  return { verdict, exitCode, reason: REASONS[reason] };
}

function check(actual, expected, message) {
  assert.deepEqual(
    {
      verdict: actual.verdict,
      exitCode: actual.exitCode,
      reason: actual.reason,
    },
    expected,
    message,
  );
}

// Every returning input of T-001's AC4 to AC10 and T-002's AC1 to AC6: [label, outcome, severity, expected].
// `expected` is null where the AC asserts only the verdict.
const cases = [];

function add(label, outcome, severity, expected) {
  cases.push({ label, outcome, severity, expected });
}

// AC4
for (const status of ["INCOMPLETE", "FAILED", "STOPPED"])
  for (const severity of ["WARNING", "SERIOUS"])
    add(
      `AC4 ${status} ${severity}`,
      outcomeOf(prReview(counts(2, 2)), status),
      severity,
      expect("NOT_COMPLETE", 2, "NOT_COMPLETE"),
    );

// AC5
add(
  "AC5 TIMED_OUT without a read",
  outcomeOf(null, "TIMED_OUT"),
  "SERIOUS",
  expect("UNMEASURED", 4, "NO_READ"),
);
add(
  "AC5 TIMED_OUT after a read of a running PR review",
  outcomeOf(prReview(counts(2, 2), { status: "RUNNING" }), "TIMED_OUT"),
  "SERIOUS",
  expect("NOT_COMPLETE", 2, "TIMED_OUT_READ"),
);
add(
  "AC5 TIMED_OUT after a read of a running COMMIT review",
  outcomeOf(
    prReview(counts(2, 2), {
      status: "RUNNING",
      kind: "COMMIT",
      assessments: [assessment("COMPLETED", [finding("SERIOUS", "NEW")])],
    }),
    "TIMED_OUT",
  ),
  "SERIOUS",
  expect("NOT_COMPLETE", 2, "TIMED_OUT_READ"),
);

// AC6
add(
  "AC6 COMPLETED without a review",
  outcomeOf(null, "COMPLETED"),
  "WARNING",
  expect("UNMEASURED", 4, "UNREADABLE"),
);

// AC7
for (const auditMode of ["CODE_ONLY", ""])
  for (const status of ["COMPLETED", "TIMED_OUT"])
    add(
      `AC7 audit_mode ${JSON.stringify(auditMode)} ${status}`,
      outcomeOf(
        prReview(counts(2, 2), {
          kind: "REVISION_SCAN",
          audit_mode: auditMode,
        }),
        status,
      ),
      "SERIOUS",
      expect("NOT_COMPLETE", 2, "AUDIT"),
    );

// AC8
for (const [open, serious, severity, verdict, exitCode] of [
  [0, 0, "WARNING", "THRESHOLD_NOT_REACHED", 0],
  [0, 0, "SERIOUS", "THRESHOLD_NOT_REACHED", 0],
  [1, 0, "WARNING", "THRESHOLD_REACHED", 3],
  [1, 0, "SERIOUS", "THRESHOLD_NOT_REACHED", 0],
  [3, 1, "WARNING", "THRESHOLD_REACHED", 3],
  [3, 1, "SERIOUS", "THRESHOLD_REACHED", 3],
])
  add(
    `AC8 COUNTS(${open}, ${serious}) ${severity}`,
    outcomeOf(prReview(counts(open, serious))),
    severity,
    expect(verdict, exitCode, verdict),
  );

// AC9
add(
  "AC9 a dismissed listed finding with COUNTS(0, 0)",
  outcomeOf(
    prReview(counts(0, 0), {
      assessments: [
        assessment("COMPLETED", [
          finding("SERIOUS", "NEW", { validation: "DISMISSED" }),
        ]),
      ],
    }),
  ),
  "SERIOUS",
  { verdict: "THRESHOLD_NOT_REACHED" },
);
add(
  "AC9 an earlier open finding counted in COUNTS(1, 1)",
  outcomeOf(
    prReview({
      ...counts(1, 1),
      earlier_findings: [{ id: findingId, severity: "SERIOUS" }],
    }),
  ),
  "SERIOUS",
  { verdict: "THRESHOLD_REACHED" },
);

// AC10
for (const severity of ["WARNING", "SERIOUS"]) {
  const field = severity === "WARNING" ? "open_findings" : "serious_findings";
  const other = severity === "WARNING" ? "serious_findings" : "open_findings";
  const base = { [other]: 0, accepted_risks: 0, not_assessed: [] };
  const unusable = [
    ["open_items absent", review()],
    ["open_items null", prReview(null)],
    ...[-1, 1.5, "1", null].map((value) => [
      `${field} ${JSON.stringify(value)}`,
      prReview({ ...base, [field]: value }),
    ]),
    [`${field} removed`, prReview(base)],
  ];
  for (const [label, reviewValue] of unusable)
    add(
      `AC10 ${label} ${severity}`,
      outcomeOf(reviewValue),
      severity,
      expect("UNMEASURED", 4, "NO_COUNTS"),
    );
}
add(
  "AC10 only serious_findings is read for SERIOUS",
  outcomeOf(
    prReview({
      open_findings: "x",
      serious_findings: 1,
      accepted_risks: 0,
      not_assessed: [],
    }),
  ),
  "SERIOUS",
  { verdict: "THRESHOLD_REACHED" },
);
add(
  "AC10 only open_findings is read for WARNING",
  outcomeOf(
    prReview({
      open_findings: 0,
      serious_findings: "x",
      accepted_risks: 0,
      not_assessed: [],
    }),
  ),
  "WARNING",
  { verdict: "THRESHOLD_NOT_REACHED" },
);

// T-002 inputs, labelled "T-002 AC<n> " so they never join T-001's slices.
const head = "a".repeat(40);
const base = "b".repeat(40);

function commitReview(changes = {}) {
  return {
    ...review(),
    kind: "COMMIT",
    head_commit_sha: head,
    base_commit_sha: base,
    ...changes,
  };
}

function codeRecord(headSha, baseSha, status, findings, extra = {}) {
  return {
    id: findingId,
    head_commit_sha: headSha,
    base_commit_sha: baseSha,
    status,
    incompleteness_kind: null,
    findings,
    ...extra,
  };
}

function withFindings(findings, changes = {}) {
  return commitReview({
    assessments: [assessment("COMPLETED", findings)],
    ...changes,
  });
}

function measured(verdict) {
  return verdict === "THRESHOLD_REACHED"
    ? expect("THRESHOLD_REACHED", 3, "THRESHOLD_REACHED")
    : expect("THRESHOLD_NOT_REACHED", 0, "THRESHOLD_NOT_REACHED");
}

// T-002 AC1
for (const [severity, lifecycle, threshold, verdict] of [
  ["SERIOUS", "NEW", "SERIOUS", "THRESHOLD_REACHED"],
  ["SERIOUS", "NEW", "WARNING", "THRESHOLD_REACHED"],
  ["WARNING", "NEW", "WARNING", "THRESHOLD_REACHED"],
  ["WARNING", "UNCHANGED", "SERIOUS", "THRESHOLD_NOT_REACHED"],
  ["SERIOUS", "REINTRODUCED", "SERIOUS", "THRESHOLD_REACHED"],
  ["SERIOUS", "RESOLVED", "WARNING", "THRESHOLD_NOT_REACHED"],
  ["CRITICAL", "NEW", "SERIOUS", "THRESHOLD_REACHED"],
  ["NOTE", "NEW", "WARNING", "THRESHOLD_REACHED"],
  ["NOTE", "NEW", "SERIOUS", "THRESHOLD_NOT_REACHED"],
  ["", "NEW", "SERIOUS", "THRESHOLD_REACHED"],
  ["serious", "NEW", "SERIOUS", "THRESHOLD_REACHED"],
  ["FUTURE", "NEW", "SERIOUS", "THRESHOLD_REACHED"],
  ["SERIOUS", "resolved", "SERIOUS", "THRESHOLD_REACHED"],
])
  add(
    `T-002 AC1 (${JSON.stringify(severity)}, ${lifecycle}) ${threshold}`,
    outcomeOf(withFindings([finding(severity, lifecycle)])),
    threshold,
    measured(verdict),
  );
for (const threshold of ["WARNING", "SERIOUS"])
  add(
    `T-002 AC1 no findings ${threshold}`,
    outcomeOf(withFindings([])),
    threshold,
    measured("THRESHOLD_NOT_REACHED"),
  );

// T-002 AC2
for (const kind of [
  "DEPLOYMENT",
  "PATCH",
  "FILES",
  "MERGE_GROUP",
  "REVISION_SCAN",
  "FUTURE_KIND",
  "pull_request",
])
  add(
    `T-002 AC2 ${kind}`,
    outcomeOf(
      withFindings([finding("SERIOUS", "NEW")], {
        kind,
        open_items: counts(0, 0),
      }),
    ),
    "SERIOUS",
    { verdict: "THRESHOLD_REACHED" },
  );

// T-002 AC3
add(
  "T-002 AC3 an INCOMPLETE assessment",
  outcomeOf(
    commitReview({
      assessments: [assessment("INCOMPLETE", [finding("SERIOUS", "NEW")])],
    }),
  ),
  "SERIOUS",
  { verdict: "THRESHOLD_REACHED" },
);

// T-002 AC4
add(
  "T-002 AC4 a dismissed finding with zero counts",
  outcomeOf(
    withFindings(
      [
        finding("SERIOUS", "NEW", {
          validation: "DISMISSED",
          latest_validation: {
            validation: "DISMISSED",
            recorded_at: "2026-12-01T00:00:00Z",
            source: "UI",
          },
        }),
      ],
      {
        open_items: {
          open_findings: 0,
          serious_findings: 0,
          accepted_risks: 1,
          not_assessed: [],
        },
      },
    ),
  ),
  "SERIOUS",
  { verdict: "THRESHOLD_REACHED" },
);
add(
  "T-002 AC4 no findings with COUNTS(5, 5)",
  outcomeOf(withFindings([], { open_items: counts(5, 5) })),
  "SERIOUS",
  { verdict: "THRESHOLD_NOT_REACHED" },
);

// T-002 AC5
const serious = finding("SERIOUS", "NEW");
for (const [label, record, reviewHead, reviewBase, verdict] of [
  [
    "uppercase SHAs",
    codeRecord("A".repeat(40), "B".repeat(40), "COMPLETED", [serious]),
    head,
    base,
    "THRESHOLD_REACHED",
  ],
  [
    "partial record",
    codeRecord(head, base, "INCOMPLETE", [serious], {
      incompleteness_kind: "EVIDENCE_UNAVAILABLE",
    }),
    head,
    base,
    "THRESHOLD_REACHED",
  ],
  [
    "other head",
    codeRecord("c".repeat(40), base, "COMPLETED", [serious]),
    head,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
  [
    "other base",
    codeRecord(head, "c".repeat(40), "COMPLETED", [serious]),
    head,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
  [
    "review SHAs null",
    codeRecord("c".repeat(40), "c".repeat(40), "COMPLETED", [serious]),
    null,
    null,
    "THRESHOLD_REACHED",
  ],
  [
    "empty record head",
    codeRecord("", base, "COMPLETED", [serious]),
    null,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
  [
    "unknown record status",
    codeRecord(head, base, "FUTURE", [serious]),
    head,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
  [
    "withheld finding",
    codeRecord(head, base, "COMPLETED", [
      serious,
      finding("WARNING", "NEW", {
        risk_domain: "[withheld: environment value]",
      }),
    ]),
    head,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
  [
    "findings not an array",
    codeRecord(head, base, "COMPLETED", "x"),
    head,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
  [
    "null finding entry",
    codeRecord(head, base, "COMPLETED", [serious, null]),
    head,
    base,
    "THRESHOLD_NOT_REACHED",
  ],
])
  add(
    `T-002 AC5 ${label}`,
    outcomeOf(
      withFindings([], {
        head_commit_sha: reviewHead,
        base_commit_sha: reviewBase,
        code_assessment: record,
      }),
    ),
    "SERIOUS",
    measured(verdict),
  );
add(
  "T-002 AC5 code record without assessments",
  outcomeOf(
    commitReview({
      assessments: [],
      assessment_count: 0,
      code_assessment: codeRecord("A".repeat(40), "B".repeat(40), "COMPLETED", [
        serious,
      ]),
    }),
  ),
  "SERIOUS",
  measured("THRESHOLD_REACHED"),
);

// T-002 AC6
const { severity: _severity, ...noSeverity } = finding("SERIOUS", "NEW");
const { lifecycle_state: _lifecycle, ...noLifecycle } = finding(
  "SERIOUS",
  "NEW",
);
for (const [label, findings] of [
  ["findings null", null],
  ["findings an object", {}],
  ["a null finding", [null]],
  ["severity 7", [finding(7, "NEW")]],
  ["severity removed", [noSeverity]],
  ["lifecycle_state removed", [noLifecycle]],
])
  add(
    `T-002 AC6 ${label}`,
    outcomeOf(withFindings(findings)),
    "WARNING",
    expect("UNMEASURED", 4, "UNREADABLE"),
  );
add(
  "T-002 AC6 unreadable findings win over reaching findings",
  outcomeOf(
    commitReview({
      assessments: [
        assessment("COMPLETED", null),
        assessment("COMPLETED", [finding("SERIOUS", "NEW")]),
      ],
      assessment_count: 2,
      code_assessment: codeRecord("A".repeat(40), "B".repeat(40), "COMPLETED", [
        finding("SERIOUS", "NEW"),
      ]),
    }),
  ),
  "SERIOUS",
  expect("UNMEASURED", 4, "UNREADABLE"),
);

function run(prefix) {
  const selected = cases.filter(({ label }) => label.startsWith(prefix));
  assert.ok(selected.length > 0, `no cases for ${prefix}`);
  for (const { label, outcome, severity, expected } of selected) {
    const actual = evaluateFailOn(outcome, severity);
    if ("exitCode" in expected) check(actual, expected, label);
    else assert.equal(actual.verdict, expected.verdict, label);
  }
  return selected.length;
}

test("fail-on is exported from the package entry point", async () => {
  assert.equal(typeof evaluateFailOn, "function");
  const declarations = await readFile(
    new URL("../dist/index.d.ts", import.meta.url),
    "utf8",
  );
  for (const name of ["FailOnSeverity", "FailOnVerdict", "FailOnResult"])
    assert.match(
      declarations,
      new RegExp(
        String.raw`export\s+(?:declare\s+)?(?:type|interface)\s+${name}\b|export\s+(?:type\s+)?\{[^}]*\b${name}\b[^}]*\}`,
      ),
      name,
    );
});

test("fail-on refuses a severity other than WARNING or SERIOUS", () => {
  const outcome = outcomeOf(prReview(counts(0, 0)));
  for (const severity of [
    "serious",
    "warning",
    "CRITICAL",
    "NOTE",
    "",
    undefined,
  ])
    assert.throws(
      () => evaluateFailOn(outcome, severity),
      (error) =>
        error instanceof TypeError &&
        error.message === "failOn must be WARNING or SERIOUS",
      String(severity),
    );
});

test("fail-on refuses an outcome that is not a ReviewOutcome", () => {
  for (const outcome of [undefined, null, "COMPLETED", {}, { status: 7 }])
    assert.throws(
      () => evaluateFailOn(outcome, "SERIOUS"),
      (error) =>
        error instanceof TypeError &&
        error.message === "outcome must be a ReviewOutcome",
      JSON.stringify(outcome) ?? "undefined",
    );
});

test("fail-on reports an unfinished review as not complete whatever it found", () => {
  assert.equal(run("AC4 "), 6);
});

test("fail-on reports a timed-out wait as unmeasured without a read and not complete after one", () => {
  assert.equal(run("AC5 "), 3);
});

test("fail-on reports a completed outcome without a review as unmeasured", () => {
  assert.equal(run("AC6 "), 1);
});

test("fail-on reports a whole-repository review as not complete", () => {
  assert.equal(run("AC7 "), 4);
});

test("fail-on measures a completed pull-request review by its open_items counts alone", () => {
  assert.equal(run("AC8 "), 6);
});

test("fail-on on a pull request follows the server's counts, not the listed findings", () => {
  assert.equal(run("AC9 "), 2);
});

test("fail-on reports a pull-request review without usable open_items counts as unmeasured", () => {
  assert.equal(run("AC10 "), 16);
});

test("fail-on leaves the outcome unchanged and returns only its four fields", () => {
  assert.ok(cases.length >= 38);
  for (const { label, outcome, severity } of cases) {
    const before = structuredClone(outcome);
    const result = evaluateFailOn(outcome, severity);
    assert.equal(result.severity, severity, label);
    assert.deepEqual(
      Object.keys(result).sort(),
      ["exitCode", "reason", "severity", "verdict"],
      label,
    );
    assert.deepEqual(outcome, before, label);
  }
});

test("fail-on counts unresolved findings of a review that is not a pull request", () => {
  assert.equal(run("T-002 AC1 "), 15);
});

test("fail-on uses unresolved findings for every kind but PULL_REQUEST", () => {
  assert.equal(run("T-002 AC2 "), 7);
});

test("fail-on counts findings of every assessment of a completed non-pull-request review", () => {
  assert.equal(run("T-002 AC3 "), 1);
});

test("fail-on ignores finding decisions and open_items on a review that is not a pull request", () => {
  assert.equal(run("T-002 AC4 "), 2);
});

test("fail-on counts code findings only from a decodable code record of the reviewed commits", () => {
  assert.equal(run("T-002 AC5 "), 11);
});

test("fail-on reports unreadable environment findings as unmeasured", () => {
  assert.equal(run("T-002 AC6 "), 7);
});
