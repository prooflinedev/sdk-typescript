import assert from "node:assert/strict";
import test from "node:test";
import { renderFindingEvidenceMarkdown as render } from "../dist/index.js";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const OTHER = "c".repeat(40);
const URL_AT_HEAD = `https://github.com/acme/api/blob/${HEAD}/src/store.rs#L14`;
const review = {
  kind: "PULL_REQUEST",
  head_commit_sha: HEAD,
  base_commit_sha: BASE,
};

const ref = (overrides) => ({
  kind: "repository_file",
  label: "src/store.rs:14",
  provenance_status: "VERIFIED_REPOSITORY_READ",
  commit_sha: HEAD,
  url: URL_AT_HEAD,
  ...overrides,
});
const finding = (overrides) => ({
  severity: "SERIOUS",
  claim: "The old release still reads the column",
  evidence_refs: [ref()],
  ...overrides,
});
const items = (markdown) =>
  markdown.split("\n").filter((line) => line.startsWith("- "));
// What follows "how it was obtained" on the only cited reference.
const position = (reference, against = review) =>
  items(render(finding({ evidence_refs: [ref(reference)] }), against))[0].split(
    " — ",
  )[2];

test("renders heading, evidence class, explanation and references in order", () => {
  const output = render(
    finding({
      evidence_class: "CODE_ONLY",
      supporting_evidence: {
        explanation: { untrusted_text: "The migration runs first." },
        evidence_refs: [
          ref({
            kind: "text",
            label: "note",
            provenance_status: "LEGACY_UNSTRUCTURED",
            commit_sha: null,
            url: null,
            legacy_text: "Seen in the deploy log.",
          }),
        ],
      },
    }),
  );
  assert.equal(
    output,
    [
      "## SERIOUS: The old release still reads the column",
      "**Evidence class:** CODE\\_ONLY",
      "**Reviewer's explanation:** The migration runs first.",
      "**Cited references**",
      [
        `- [src/store.rs:14](${URL_AT_HEAD}) — VERIFIED\\_REPOSITORY\\_READ`,
        "- note — LEGACY\\_UNSTRUCTURED",
        "  - Legacy text: Seen in the deploy log.",
      ].join("\n"),
    ].join("\n\n"),
  );
});

test("says the evidence class is not recorded and omits an absent explanation", () => {
  for (const supporting_evidence of [
    undefined,
    null,
    { evidence_refs: [] },
    { evidence_refs: [], explanation: null },
    { evidence_refs: [], explanation: { untrusted_text: " \n " } },
  ]) {
    const output = render(
      finding({ evidence_class: null, supporting_evidence }),
    );
    assert.match(output, /\*\*Evidence class:\*\* not recorded/);
    assert.doesNotMatch(output, /explanation/i);
  }
});

test("lists a reference once when the finding and its support both cite it", () => {
  const second = ref({ label: "src/store.rs:30", start_line: 30 });
  const output = render(
    finding({
      evidence_refs: [ref(), ref()],
      supporting_evidence: { evidence_refs: [second, ref()] },
    }),
  );
  assert.equal(items(output).length, 2);
});

test("keeps references apart when they differ only in commit or provenance", () => {
  const output = render(
    finding({
      evidence_refs: [
        ref({ url: null }),
        ref({ url: null, commit_sha: BASE }),
        ref({ url: null, provenance_status: "LEGACY_UNSTRUCTURED" }),
      ],
    }),
  );
  assert.equal(items(output).length, 3);
});

test("says when no reference is recorded", () => {
  const output = render(finding({ evidence_refs: [] }), review);
  assert.match(output, /No cited references are recorded\./);
  assert.equal(items(output).length, 0);
});

test("adds no commit position without the review", () => {
  const output = render(finding());
  assert.equal(
    items(output)[0],
    `- [src/store.rs:14](${URL_AT_HEAD}) — VERIFIED\\_REPOSITORY\\_READ`,
  );
  assert.doesNotMatch(output, /reviewed head|commit/);
});

test("places each cited file at the reviewed head, base or another commit", () => {
  assert.equal(position({}), "read at the reviewed head `aaaaaaa`");
  assert.equal(
    position({ commit_sha: BASE }),
    "read at the base commit `bbbbbbb`",
  );
  assert.equal(
    position({ commit_sha: OTHER }),
    "read at another commit `ccccccc`",
  );
  assert.equal(
    position({ commit_sha: HEAD.toUpperCase() }),
    "read at the reviewed head `aaaaaaa`",
  );
});

test("gives no commit position to a reference that is not a file", () => {
  assert.equal(position({ kind: "commit" }), undefined);
  assert.equal(position({ kind: "workflow_run", commit_sha: null }), undefined);
});

test("says read only for a verified repository read", () => {
  for (const provenance_status of [
    "PINNED_WORLD_ENTITY",
    "EXECUTED_DETERMINISTIC_TEST",
    "EXECUTED_SANDBOX_EXPERIMENT",
    "PROVIDER_REFERENCE",
    "RECORDED_READ",
    "LEGACY_UNSTRUCTURED",
    "verified_repository_read",
    undefined,
  ]) {
    assert.equal(
      position({ provenance_status }),
      "cited at the reviewed head `aaaaaaa`",
    );
  }
});

test("names a companion repository and never compares its commit", () => {
  const companion = {
    kind: "companion_repository_file",
    companion_repository: "acme/schema",
  };
  for (const commit_sha of [HEAD, BASE, OTHER]) {
    assert.equal(
      position({ ...companion, commit_sha }),
      `read at commit \`${commit_sha.slice(0, 7)}\` of companion repository acme/schema`,
    );
  }
  assert.equal(
    position({ ...companion, commit_sha: null }),
    "read in companion repository acme/schema; commit not recorded",
  );
  assert.equal(
    position({ ...companion, companion_repository: null }),
    "read at commit `aaaaaaa` of a companion repository whose name is not recorded",
  );
});

test("says what is known when a commit is missing", () => {
  assert.equal(position({ commit_sha: null }), "read; commit not recorded");
  assert.equal(
    position({ commit_sha: "aaaaaaa" }),
    "read; commit not recorded as a full SHA",
  );
  const noHead = { ...review, head_commit_sha: null };
  assert.equal(
    position({}, noHead),
    "read at commit `aaaaaaa`, not the base commit; the review records no head commit",
  );
  assert.equal(
    position({ commit_sha: BASE }, noHead),
    "read at the base commit `bbbbbbb`",
  );
  const noBase = { ...review, base_commit_sha: undefined };
  assert.equal(position({}, noBase), "read at the reviewed head `aaaaaaa`");
  assert.equal(
    position({ commit_sha: OTHER }, noBase),
    "read at commit `ccccccc`, not the reviewed head; the review records no base commit",
  );
  assert.equal(
    position({}, { kind: "PULL_REQUEST" }),
    "read at commit `aaaaaaa`; the review records no head or base commit",
  );
});

test("does not call a patch review's head revision a commit", () => {
  const patch = { ...review, kind: "PATCH" };
  assert.equal(
    position({}, patch),
    "read at the reviewed patch, revision `aaaaaaa` (not a commit)",
  );
  assert.equal(
    position({ commit_sha: BASE }, patch),
    "read at the base commit `bbbbbbb`",
  );
});

// One attempt per construct that GitHub would otherwise act on.
const HOSTILE =
  "@octocat #1 GH-2 o/r#3 $x$ $$y$$ <img src=x> [a](javascript:b) `c` **d** https://e.test www.e.test ftp://e.test &#64;f \\#g\n# h";
const INERT =
  "<span>@</span>octocat <span>#</span>1 GH<span>-</span>2 o/r<span>#</span>3 " +
  "<span>$</span>x<span>$</span> <span>$</span><span>$</span>y<span>$</span><span>$</span> " +
  "&lt;img src=x&gt; \\[a\\](javascript:b) \\`c\\` \\*\\*d\\*\\* https&#58;//e.test www&#46;e.test " +
  "ftp<span>:</span>//e.test &amp;<span>#</span>64;f \\\\<span>#</span>g <span>#</span> h";

test("keeps every recorded field as text", () => {
  const output = render(
    finding({
      severity: HOSTILE,
      claim: HOSTILE,
      evidence_class: HOSTILE,
      supporting_evidence: {
        explanation: { untrusted_text: HOSTILE },
        evidence_refs: [],
      },
      evidence_refs: [
        ref({
          label: HOSTILE,
          url: null,
          provenance_status: HOSTILE,
          legacy_text: HOSTILE,
          companion_repository: HOSTILE,
          repository_path: HOSTILE,
          kind: HOSTILE,
          commit_sha: HOSTILE,
        }),
      ],
    }),
    { kind: HOSTILE, head_commit_sha: HOSTILE, base_commit_sha: HOSTILE },
  );
  assert.equal(
    output,
    [
      `## ${INERT}: ${INERT}`,
      `**Evidence class:** ${INERT}`,
      `**Reviewer's explanation:** ${INERT}`,
      "**Cited references**",
      [
        `- ${INERT} — ${INERT} — cited in companion repository ${INERT}; commit not recorded as a full SHA`,
        `  - Legacy text: ${INERT}`,
      ].join("\n"),
    ].join("\n\n"),
  );
});

test("leaves no URL to autolink when it does not start at a word boundary", () => {
  assert.match(
    render(finding({ claim: "1https://e.test _http://e.test _www.e.test" })),
    /^## SERIOUS: 1https<span>:<\/span>\/\/e\.test \\_http<span>:<\/span>\/\/e\.test \\_www<span>\.<\/span>e\.test$/m,
  );
});

test("keeps a label from breaking its link or starting a nested block", () => {
  assert.match(
    render(finding({ evidence_refs: [ref({ label: "a](x) @b" })] })),
    /^- \[a\\\]\(x\) <span>@<\/span>b\]\(https:/m,
  );
  for (const [label, expected] of [
    ["- item", "\\- item"],
    ["1. item", "1\\. item"],
    ["  ", "unlabelled reference"],
  ]) {
    const output = render(
      finding({ evidence_refs: [ref({ label, url: null })] }),
    );
    assert.equal(
      items(output)[0],
      `- ${expected} — VERIFIED\\_REPOSITORY\\_READ`,
    );
  }
});

test("links only HTTP and HTTPS URLs", () => {
  const item = (url) =>
    items(render(finding({ evidence_refs: [ref({ label: "l", url })] })))[0];
  const how = " — VERIFIED\\_REPOSITORY\\_READ";
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "ftp://e.test/x",
    "mailto:a@e.test",
    "/relative",
    "//e.test/x",
    "",
    null,
    7,
  ]) {
    assert.equal(item(url), `- l${how}`);
  }
  assert.equal(item("http://e.test/a"), `- [l](http://e.test/a)${how}`);
  assert.equal(
    item("https://e.test/a) <b>(?q=\\"),
    `- [l](https://e.test/a%29%20%3Cb%3E%28?q=%5C)${how}`,
  );
});

test("throws a TypeError for something that is not a finding", () => {
  for (const value of [
    undefined,
    null,
    "finding",
    7,
    [],
    {},
    { severity: "SERIOUS", claim: "c" },
    { severity: "SERIOUS", evidence_refs: [] },
    { claim: "c", evidence_refs: [] },
    // The v2 finding wraps its claim and has no evidence_refs.
    { severity: "SERIOUS", claim: { untrusted_text: "c" }, evidence: [] },
  ]) {
    assert.throws(() => render(value), TypeError);
  }
  // Array.map passes an index where the review goes.
  assert.throws(() => render(finding(), 0), TypeError);
});
