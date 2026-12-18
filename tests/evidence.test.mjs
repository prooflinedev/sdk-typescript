import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyFindingEvidence, verifyReviewEvidence } from "../dist/index.js";

function sha256(content) {
  return createHash("sha256").update(Buffer.from(content)).digest("hex");
}

function makeEvidenceRef(overrides = {}) {
  return {
    kind: "repository_file",
    label: "src/auth.ts:1-2",
    provenance_status: "VERIFIED_REPOSITORY_READ",
    repository_path: "src/auth.ts",
    start_line: 1,
    end_line: 2,
    commit_sha: "a".repeat(40),
    file_sha256: null,
    ...overrides,
  };
}

function makeFinding(overrides = {}) {
  return {
    id: "finding-1",
    claim: "Missing authorization guard",
    impact: "Unauthenticated caller can read tenant records",
    severity: "SERIOUS",
    risk_domain: "authorization",
    lifecycle_state: "NEW",
    comment_reactions: [],
    rule_refs: [],
    symbols: [],
    evidence_refs: [],
    ...overrides,
  };
}

function makeReview(overrides = {}) {
  return {
    id: "review-1",
    status: "COMPLETED",
    head_commit_sha: "a".repeat(40),
    assessment_count: 1,
    assessments: [],
    ...overrides,
  };
}

async function withTempWorkspace(fn) {
  const dir = await mkdtemp(join(tmpdir(), "proofline-evidence-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("verifyReviewEvidence classifies matched, drifted, missing, and non-file references across ENV and CODE lanes", async () => {
  await withTempWorkspace(async (root) => {
    const authText = "export function check() {\n  return true;\n}\n";
    const driftedOriginal = "const timeout = 1000;\n";
    const driftedLocal = "const timeout = 5000;\n";

    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "src/auth.ts"), authText);
    await writeFile(join(root, "src/config.ts"), driftedLocal);

    const review = makeReview({
      assessments: [
        {
          id: "env-assessment-1",
          findings: [
            makeFinding({
              id: "f-matched",
              evidence_refs: [
                makeEvidenceRef({
                  repository_path: "src/auth.ts",
                  file_sha256: sha256(authText).toUpperCase(),
                  start_line: 1,
                  end_line: 3,
                }),
                makeEvidenceRef({
                  kind: "world_entity",
                  repository_path: null,
                  label: "aws:iam:role/prod-api",
                  provenance_status: "PINNED_WORLD_ENTITY",
                  start_line: null,
                  end_line: null,
                }),
              ],
            }),
            makeFinding({
              id: "f-drifted",
              severity: "WARNING",
              evidence_refs: [
                makeEvidenceRef({
                  repository_path: "src/config.ts",
                  file_sha256: sha256(driftedOriginal),
                  start_line: 1,
                  end_line: 1,
                }),
              ],
            }),
          ],
        },
      ],
      code_assessment: {
        id: "code-assessment-1",
        findings: [
          makeFinding({
            id: "f-missing",
            evidence_refs: [
              makeEvidenceRef({
                repository_path: "src/deleted.ts",
                file_sha256: sha256("gone"),
                start_line: 1,
                end_line: 1,
              }),
            ],
          }),
        ],
      },
    });

    const report = await verifyReviewEvidence(review, { root });
    assert.equal(report.reviewId, "review-1");
    assert.equal(report.headCommitSha, "a".repeat(40));
    assert.deepEqual(report.summary, {
      total: 3,
      matched: 1,
      drifted: 1,
      missing: 1,
      unverifiable: 0,
      lineOutOfRange: 0,
      skippedNonRepositoryFileRefs: 1,
    });

    const [matched, drifted, missing] = report.refs;
    assert.equal(matched.lane, "ENV");
    assert.equal(matched.status, "MATCHED");
    assert.equal(matched.unverifiableReason, null);
    assert.equal(matched.lineCheck, "IN_RANGE");
    assert.equal(matched.localLineCount, 3);
    assert.equal(matched.expectedSha256, sha256(authText));
    assert.equal(matched.actualSha256, sha256(authText));

    assert.equal(drifted.lane, "ENV");
    assert.equal(drifted.status, "DRIFTED");
    assert.equal(drifted.expectedSha256, sha256(driftedOriginal));
    assert.equal(drifted.actualSha256, sha256(driftedLocal));
    assert.equal(drifted.lineCheck, "IN_RANGE");

    assert.equal(missing.lane, "CODE");
    assert.equal(missing.assessmentId, "code-assessment-1");
    assert.equal(missing.status, "MISSING");
    assert.equal(missing.lineCheck, "NOT_CHECKED");
    assert.equal(missing.localLineCount, null);
    assert.equal(missing.actualSha256, null);
  });
});

test("verifyFindingEvidence blocks traversal, symlink escapes, directories, oversized files, and invalid digests", async () => {
  await withTempWorkspace(async (parent) => {
    const root = join(parent, "repo");
    const outside = join(parent, "secret.txt");
    const outsideDir = join(parent, "outside-dir");
    await mkdir(join(root, "src/subdir"), { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(outside, "top-secret-token\n");
    await writeFile(join(outsideDir, "leak.ts"), "secret-dir-file\n");
    await symlink(outside, join(root, "src/escape.ts"));
    await symlink(outsideDir, join(root, "src/linked-dir"));
    await writeFile(join(root, "src/normal.ts"), "line1\nline2");
    await writeFile(join(root, "src/big.ts"), "x".repeat(256));

    const finding = makeFinding({
      evidence_refs: [
        makeEvidenceRef({
          repository_path: "../secret.txt",
          file_sha256: sha256("top-secret-token\n"),
        }),
        makeEvidenceRef({
          repository_path: "src\\normal.ts",
          file_sha256: sha256("line1\nline2"),
        }),
        makeEvidenceRef({
          repository_path: "C:normal.ts",
          file_sha256: sha256("line1\nline2"),
        }),
        makeEvidenceRef({
          repository_path: "src/escape.ts",
          file_sha256: sha256("top-secret-token\n"),
        }),
        makeEvidenceRef({
          repository_path: "src/linked-dir/leak.ts",
          file_sha256: sha256("secret-dir-file\n"),
        }),
        makeEvidenceRef({
          repository_path: "src/subdir",
          file_sha256: sha256(""),
        }),
        makeEvidenceRef({
          repository_path: "src/big.ts",
          file_sha256: sha256("x".repeat(256)),
        }),
        makeEvidenceRef({
          repository_path: "src/normal.ts",
          file_sha256: null,
          start_line: null,
          end_line: null,
        }),
        makeEvidenceRef({
          repository_path: "src/normal.ts",
          file_sha256: "not-a-valid-sha256",
          start_line: 1,
          end_line: 2,
        }),
      ],
    });

    const report = await verifyFindingEvidence(finding, {
      root,
      maxFileBytes: 128,
      assessmentId: "a-1",
      lane: "CODE",
    });

    assert.equal(report.summary.total, 9);
    assert.equal(report.summary.unverifiable, 9);
    assert.deepEqual(
      report.refs.map((r) => [
        r.repositoryPath,
        r.unverifiableReason,
        r.actualSha256 !== null,
      ]),
      [
        ["../secret.txt", "INVALID_PATH", false],
        ["src\\normal.ts", "INVALID_PATH", false],
        ["C:normal.ts", "INVALID_PATH", false],
        ["src/escape.ts", "SYMLINK_ESCAPE", false],
        ["src/linked-dir/leak.ts", "SYMLINK_ESCAPE", false],
        ["src/subdir", "NOT_A_FILE", false],
        ["src/big.ts", "FILE_TOO_LARGE", false],
        ["src/normal.ts", "NO_FILE_DIGEST", true],
        ["src/normal.ts", "INVALID_FILE_DIGEST", true],
      ],
    );
    assert.equal(report.refs[7].lineCheck, "NOT_CITED");
    assert.equal(report.refs[8].lineCheck, "IN_RANGE");
    assert.equal(report.refs[8].localLineCount, 2);
    assert.equal(report.refs[0].lane, "CODE");
    assert.equal(report.refs[0].assessmentId, "a-1");
  });
});

test("line bounds checking catches out-of-range and inverted line citations independently of digest match", async () => {
  await withTempWorkspace(async (root) => {
    const content = "one\ntwo\n";
    await writeFile(join(root, "a.ts"), content);
    await writeFile(join(root, "empty.ts"), "");

    const finding = makeFinding({
      evidence_refs: [
        makeEvidenceRef({
          repository_path: "a.ts",
          file_sha256: sha256(content),
          start_line: 1,
          end_line: 5,
        }),
        makeEvidenceRef({
          repository_path: "a.ts",
          file_sha256: sha256(content),
          start_line: 2,
          end_line: 1,
        }),
        makeEvidenceRef({
          repository_path: "empty.ts",
          file_sha256: sha256(""),
          start_line: 1,
          end_line: 1,
        }),
      ],
    });

    const report = await verifyFindingEvidence(finding, { root });
    assert.equal(report.summary.matched, 3);
    assert.equal(report.summary.lineOutOfRange, 3);
    assert.deepEqual(
      report.refs.map((r) => [r.status, r.lineCheck, r.localLineCount]),
      [
        ["MATCHED", "OUT_OF_RANGE", 2],
        ["MATCHED", "OUT_OF_RANGE", 2],
        ["MATCHED", "OUT_OF_RANGE", 0],
      ],
    );
  });
});

test("verifyReviewEvidence accepts ReviewOutcome (including null review) and validates maxFileBytes", async () => {
  await withTempWorkspace(async (root) => {
    const empty = await verifyReviewEvidence({ review: null }, { root });
    assert.equal(empty.reviewId, null);
    assert.equal(empty.headCommitSha, null);
    assert.equal(empty.refs.length, 0);
    assert.equal(empty.summary.total, 0);

    await assert.rejects(
      () => verifyReviewEvidence({ review: null }, { root, maxFileBytes: 0 }),
      TypeError,
    );
    await assert.rejects(
      () => verifyReviewEvidence({ review: null }, { root, maxFileBytes: 1.5 }),
      TypeError,
    );
  });
});
