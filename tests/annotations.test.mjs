import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeData,
  escapeProperty,
  extractFindings,
  formatWorkflowAnnotations,
  renderJobSummary,
  sanitizeTerminal,
  writeWorkflowAnnotations,
} from "../dist/index.js";

const headCommitSha = "a46a1b28e5236da5564709771d10baaf6bc31180";

test("escape sequences and terminal sanitization match Proofline CLI rules", () => {
  // Parity with proofline-cli tests/annotations.rs
  assert.equal(escapeData("50% a\r\nb::c"), "50%25 a\uFFFD%0Ab::c");
  assert.equal(escapeData("x\n::add-mask::secret"), "x%0A::add-mask::secret");
  assert.equal(escapeProperty("a:b,c%\nd"), "a%3Ab%2Cc%25%0Ad");
  assert.equal(escapeData("ok\u001b[2J"), "ok\uFFFD[2J");

  // Parity with proofline-cli tests/text.rs
  assert.equal(sanitizeTerminal("ok\u001b[2Jgone\r"), "ok\uFFFD[2Jgone\uFFFD");
  assert.equal(sanitizeTerminal("a\u009b31m"), "a\uFFFD31m");
  assert.equal(sanitizeTerminal("line\n\tindent"), "line\n\tindent");
  assert.equal(sanitizeTerminal("file\u202Egpj.exe"), "file\uFFFDgpj.exe");
  assert.equal(
    sanitizeTerminal("text\u2066hidden\u2069"),
    "text\uFFFDhidden\uFFFD",
  );
  assert.equal(sanitizeTerminal("Café — résumé"), "Café — résumé");
});

test("extractFindings aggregates and prioritizes findings from code and environment assessments", () => {
  const sampleReview = {
    id: "00000000-0000-7000-8000-000000000001",
    status: "COMPLETED",
    assessment_count: 1,
    head_commit_sha: headCommitSha,
    code_assessment: {
      id: "00000000-0000-7000-8000-000000000010",
      status: "COMPLETED",
      base_commit_sha: "0000000000000000000000000000000000000000",
      head_commit_sha: headCommitSha,
      findings: [
        {
          id: "f-code-warn",
          severity: "WARNING",
          risk_domain: "error_handling",
          claim: "Unchecked return value in worker loop",
          impact: "Worker may terminate silently",
          remediation: "Handle rejected promise",
          lifecycle_state: "NEW",
          evidence_refs: [
            {
              kind: "repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: headCommitSha,
              repository_path: "src/worker.ts",
              start_line: 45,
              end_line: 48,
            },
          ],
        },
        {
          id: "f-code-resolved",
          severity: "SERIOUS",
          risk_domain: "injection",
          claim: "Old resolved injection",
          impact: "None",
          lifecycle_state: "RESOLVED",
        },
      ],
    },
    assessments: [
      {
        id: "00000000-0000-7000-8000-000000000020",
        environment_display_name: "production",
        status: "COMPLETED",
        checks: {
          receipt_recorded: true,
          status: "READY",
          families: [],
        },
        domains: [],
        findings: [
          {
            id: "f-env-serious",
            severity: "SERIOUS",
            risk_domain: "credential_exposure",
            claim: "Unmasked secret in telemetry headers",
            impact: "Auth token logged to third-party collector",
            lifecycle_state: "NEW",
            evidence_refs: [
              {
                kind: "repository_file",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: headCommitSha.toUpperCase(), // case-insensitive SHA match
                repository_path: "src/telemetry.ts",
                start_line: 12,
                end_line: 12,
              },
            ],
          },
        ],
      },
    ],
  };

  // Default unresolvedOnly: true -> f-code-resolved should be excluded
  const extracted = extractFindings(sampleReview);
  assert.equal(extracted.length, 2);

  // SERIOUS sorts before WARNING
  assert.equal(extracted[0].id, "f-env-serious");
  assert.equal(extracted[0].severity, "SERIOUS");
  assert.equal(extracted[0].lane, "production");
  assert.deepEqual(extracted[0].location, {
    path: "src/telemetry.ts",
    startLine: 12,
    endLine: 12,
  });

  assert.equal(extracted[1].id, "f-code-warn");
  assert.equal(extracted[1].severity, "WARNING");
  assert.equal(extracted[1].lane, "code");
  assert.deepEqual(extracted[1].location, {
    path: "src/worker.ts",
    startLine: 45,
    endLine: 48,
  });

  // unresolvedOnly: false -> includes resolved finding
  const all = extractFindings(sampleReview, { unresolvedOnly: false });
  assert.equal(all.length, 3);
  assert.equal(
    all.some((f) => f.id === "f-code-resolved"),
    true,
  );
});

test("evidence location resolver enforces path hygiene and commit pinning", () => {
  const review = {
    id: "00000000-0000-7000-8000-000000000001",
    status: "COMPLETED",
    assessment_count: 0,
    assessments: [],
    head_commit_sha: headCommitSha,
    code_assessment: {
      id: "00000000-0000-7000-8000-000000000010",
      status: "COMPLETED",
      base_commit_sha: "0000000000000000000000000000000000000000",
      head_commit_sha: headCommitSha,
      findings: [
        {
          id: "f-traversal",
          severity: "SERIOUS",
          risk_domain: "security",
          claim: "Path traversal ref",
          impact: "None",
          lifecycle_state: "NEW",
          evidence_refs: [
            {
              kind: "repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: headCommitSha,
              repository_path: "../etc/passwd",
              start_line: 1,
            },
          ],
        },
        {
          id: "f-companion",
          severity: "SERIOUS",
          risk_domain: "security",
          claim: "Companion repository file",
          impact: "None",
          lifecycle_state: "NEW",
          evidence_refs: [
            {
              kind: "companion_repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: headCommitSha,
              repository_path: "src/other.ts",
              start_line: 1,
            },
          ],
        },
        {
          id: "f-unverified-provenance",
          severity: "SERIOUS",
          risk_domain: "security",
          claim: "Unverified provenance",
          impact: "None",
          lifecycle_state: "NEW",
          evidence_refs: [
            {
              kind: "repository_file",
              provenance_status: "UNVERIFIED",
              commit_sha: headCommitSha,
              repository_path: "src/file.ts",
              start_line: 1,
            },
          ],
        },
        {
          id: "f-wrong-commit",
          severity: "SERIOUS",
          risk_domain: "security",
          claim: "Different commit",
          impact: "None",
          lifecycle_state: "NEW",
          evidence_refs: [
            {
              kind: "repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
              repository_path: "src/file.ts",
              start_line: 1,
            },
          ],
        },
      ],
    },
  };

  const findings = extractFindings(review);
  assert.equal(findings.length, 4);
  // All location attempts should have failed safely
  for (const f of findings) {
    assert.equal(f.location, null, `Finding ${f.id} should have null location`);
  }
});

test("formatWorkflowAnnotations emits properly escaped GitHub Actions commands", () => {
  const review = {
    id: "00000000-0000-7000-8000-000000000001",
    status: "COMPLETED",
    assessment_count: 0,
    assessments: [],
    head_commit_sha: headCommitSha,
    code_assessment: {
      id: "00000000-0000-7000-8000-000000000010",
      status: "COMPLETED",
      base_commit_sha: "0000000000000000000000000000000000000000",
      head_commit_sha: headCommitSha,
      findings: [
        {
          id: "f-serious",
          severity: "SERIOUS",
          risk_domain: "injection",
          claim: "SQL injection in query: %user_input%",
          impact: "Database read/write",
          lifecycle_state: "NEW",
          evidence_refs: [
            {
              kind: "repository_file",
              provenance_status: "VERIFIED_REPOSITORY_READ",
              commit_sha: headCommitSha,
              repository_path: "src/db/user.ts",
              start_line: 23,
              end_line: 25,
            },
          ],
        },
        {
          id: "f-no-loc",
          severity: "WARNING",
          risk_domain: "maintainability",
          claim: "Cyclomatic complexity > 25\r\nConsider refactoring",
          impact: "Hard to audit",
          lifecycle_state: "NEW",
        },
      ],
    },
  };

  const annotations = formatWorkflowAnnotations(review);
  assert.equal(annotations.length, 2);

  // 1. Located SERIOUS finding -> ::error file=...
  assert.equal(
    annotations[0],
    "::error file=src/db/user.ts,line=23,endLine=25,title=Proofline code%3A injection::SQL injection in query: %25user_input%25%0A%0ADatabase read/write",
  );

  // 2. Unlocated WARNING finding -> ::warning title=...
  assert.equal(
    annotations[1],
    "::warning title=Proofline code%3A maintainability::Cyclomatic complexity > 25\uFFFD%0AConsider refactoring%0A%0AHard to audit",
  );

  // writeWorkflowAnnotations writes lines to stream
  const written = [];
  writeWorkflowAnnotations(review, { write: (text) => written.push(text) });
  assert.equal(written.join(""), `${annotations.join("\n")}\n`);
});

test("renderJobSummary produces GitHub Flavored Markdown summary", () => {
  const outcome = {
    status: "INCOMPLETE",
    reviewUrl: "https://proofline.sh/reviews/test-review",
    reason: "one or more assessment results are unavailable or unknown",
    gaps: [
      {
        assessmentId: "00000000-0000-7000-8000-000000000099",
        status: "INCOMPLETE",
        incompletenessKind: "EVIDENCE_UNAVAILABLE",
        reasonCodes: ["EVIDENCE_TIMEOUT", "CREDIT_EXHAUSTED"],
        releaseEvidenceGap: null,
        checks: [],
      },
    ],
    review: {
      id: "00000000-0000-7000-8000-000000000001",
      status: "INCOMPLETE",
      assessment_count: 1,
      head_commit_sha: headCommitSha,
      code_assessment: {
        id: "00000000-0000-7000-8000-000000000010",
        status: "COMPLETED",
        base_commit_sha: "0000000000000000000000000000000000000000",
        head_commit_sha: headCommitSha,
        findings: [
          {
            id: "f-1",
            severity: "SERIOUS",
            risk_domain: "security",
            claim: "Command injection risk",
            impact: "Remote code execution",
            lifecycle_state: "NEW",
            evidence_refs: [
              {
                kind: "repository_file",
                provenance_status: "VERIFIED_REPOSITORY_READ",
                commit_sha: headCommitSha,
                repository_path: "src/cli.ts",
                start_line: 10,
                end_line: 14,
              },
            ],
          },
        ],
      },
      assessments: [],
    },
  };

  const md = renderJobSummary(outcome);
  assert.match(md, /## Proofline Review: ⚠️ Incomplete/);
  assert.match(md, /https:\/\/proofline\.sh\/reviews\/test-review/);
  assert.match(md, /### Assessment Gaps/);
  assert.match(md, /`00000000`/);
  assert.match(md, /EVIDENCE_UNAVAILABLE/);
  assert.match(md, /EVIDENCE_TIMEOUT, CREDIT_EXHAUSTED/);
  assert.match(md, /### Findings \(1\)/);
  assert.match(md, /🛑 Serious/);
  assert.match(md, /`src\/cli\.ts:10-14`/);
  assert.match(md, /Command injection risk/);
});
