import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { discoverCoverageFiles, ProoflineClient } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const repoId = "00000000-0000-7000-8000-000000000004";
const sha = "c".repeat(40);
const token = "plp_customer_canary_3331";
const parameters = { path: { org_id: orgId, repo_id: repoId } };
const receipt = {
  report_id: "00000000-0000-7000-8000-000000000005",
  tested_sha: sha,
  created: true,
  formats: ["LCOV", "COBERTURA", "JACOCO", "GO_PROFILE"],
  instrumented_lines: 4,
  covered_lines: 2,
};

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), "proofline-discovery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function report(root, path, content = "SF:a.ts\nend_of_record\n") {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}

async function server(t) {
  const calls = [];
  const http = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      contentType: request.headers["content-type"],
      body: Buffer.concat(chunks).toString("utf8"),
    });
    response.writeHead(201, { "Content-Type": "application/json" });
    response.end(JSON.stringify(receipt));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        http.close(resolve);
        http.closeAllConnections();
      }),
  );
  return {
    calls,
    client: new ProoflineClient({
      baseUrl: `http://127.0.0.1:${http.address().port}`,
      token,
    }),
  };
}

async function refused(fixture, upload, message) {
  await assert.rejects(
    fixture.client.uploadCoverageDirectory(parameters, {
      tested_sha: sha,
      ...upload,
    }),
    (error) => error instanceof TypeError && message.test(error.message),
  );
  assert.equal(fixture.calls.length, 0);
}

test("polyglot monorepo discovery uploads sorted POSIX names and original report text", async (t) => {
  const root = await directory(t);
  const reports = [
    {
      name: "web/coverage/lcov.info",
      content: "\uFEFFSF:app.ts\r\nDA:1,1\r\nend_of_record\r\n",
    },
    { name: "python/cobertura.xml", content: '<coverage line-rate="0.5"/>\n' },
    {
      name: "gradle/build/reports/jacoco/test/jacocoTestReport.xml",
      content: '<report name="gradle"/>\n',
    },
    {
      name: "maven/target/site/jacoco/jacoco.xml",
      content: '<report name="maven"/>\n',
    },
    {
      name: "go/cover.out",
      content: "mode: set\nexample/main.go:1.1,1.2 1 0\n",
    },
    {
      name: "go/unit.coverprofile",
      content: "mode: count\nexample/main.go:1.1,1.2 1 2\n",
    },
    { name: "Z/coverage.xml", content: "<coverage/>\n" },
    { name: "a/coverage.xml", content: "<coverage/>\r\n" },
    { name: "é/coverage.xml", content: "<coverage/>" },
  ];
  for (const { name, content } of reports) await report(root, name, content);
  reports.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  assert.deepEqual(
    await discoverCoverageFiles({ root }),
    reports.map(({ name }) => name),
  );
  const fixture = await server(t);
  assert.deepEqual(
    await fixture.client.uploadCoverageDirectory(parameters, {
      root,
      tested_sha: sha,
    }),
    receipt,
  );
  assert.deepEqual(fixture.calls, [
    {
      method: "POST",
      url: `/api/v1/organizations/${orgId}/repositories/${repoId}/coverage-reports`,
      authorization: `Bearer ${token}`,
      contentType: "application/json",
      body: JSON.stringify({ tested_sha: sha, reports }),
    },
  ]);
});

test("standard basenames match case-insensitively without matching unrelated files", async (t) => {
  const root = await directory(t);
  const names = [
    "LCOV.INFO",
    "unit.LCOV",
    "unit.LCOV.INFO",
    "Cobertura.XML",
    "COBERTURA-COVERAGE.XML",
    "Coverage.XML",
    "JaCoCo.XML",
    "JACOCoTestReport.XML",
    "Cover.OUT",
    "Coverage.OUT",
    "unit.COVERPROFILE",
    "unit.COVER.OUT",
  ];
  for (const name of [
    ...names,
    ".lcov",
    ".lcov.info",
    ".coverprofile",
    ".cover.out",
    "lcov.info.bak",
    "notcoverage.xml",
    "report.xml",
    "go.out",
    "coverprofile",
    "coverage.json",
  ])
    await report(root, name);
  await mkdir(join(root, "directory.lcov"));
  assert.deepEqual(
    await discoverCoverageFiles({ root }),
    names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  );
});

test("default exclusions skip dependencies and VCS directories but retain build and target", async (t) => {
  const root = await directory(t);
  for (const name of [
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    ".pnpm-store",
    ".venv",
    "venv",
    "__pycache__",
    "vendor",
  ]) {
    await report(root, `${name}/coverage.xml`);
    await report(root, `packages/app/${name}/lcov.info`);
  }
  const names = [
    "packages/java/build/jacocoTestReport.xml",
    "packages/java/target/jacoco.xml",
  ];
  for (const name of names) await report(root, name);
  assert.deepEqual(await discoverCoverageFiles({ root }), names);
});

test("custom exclusions match directory basenames anywhere and exact relative paths", async (t) => {
  const root = await directory(t);
  for (const name of [
    "fixtures/lcov.info",
    "packages/app/fixtures/lcov.info",
    "packages/app/lcov.info",
    "packages/legacy/coverage.xml",
    "packages/legacy-extra/coverage.xml",
    "other/packages/legacy/coverage.xml",
    "fixtures.lcov",
  ])
    await report(root, name);
  assert.deepEqual(
    await discoverCoverageFiles({
      root,
      exclude: ["fixtures", "packages/legacy", "packages/app/lcov.info"],
    }),
    [
      "fixtures.lcov",
      "other/packages/legacy/coverage.xml",
      "packages/legacy-extra/coverage.xml",
    ],
  );
});

test("file and cyclic directory symlinks are skipped", async (t) => {
  const root = await directory(t);
  const outside = await directory(t);
  await report(root, "actual/lcov.info");
  await report(outside, "coverage.xml", Buffer.from([0xff]));
  await symlink(join(outside, "coverage.xml"), join(root, "coverage.xml"));
  await symlink(outside, join(root, "outside"), "dir");
  await symlink(root, join(root, "actual/cycle"), "dir");
  await symlink(join(outside, "missing"), join(root, "missing.lcov"));
  assert.deepEqual(await discoverCoverageFiles({ root }), ["actual/lcov.info"]);
  const fixture = await server(t);
  await fixture.client.uploadCoverageDirectory(parameters, {
    root,
    tested_sha: sha,
  });
  assert.deepEqual(JSON.parse(fixture.calls[0].body).reports, [
    { name: "actual/lcov.info", content: "SF:a.ts\nend_of_record\n" },
  ]);
});

test("depth counts root as 1, defaults to 10 and accepts up to 32", async (t) => {
  const root = await directory(t);
  const names = Array.from(
    { length: 33 },
    (_, depth) => `${"d/".repeat(depth)}lcov.info`,
  );
  for (const name of names) await report(root, name);
  for (const maxDepth of [1, 2, 10, 32]) {
    assert.deepEqual(
      await discoverCoverageFiles({ root, maxDepth }),
      names.slice(0, maxDepth).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  }
  assert.deepEqual(
    await discoverCoverageFiles({ root }),
    await discoverCoverageFiles({ root, maxDepth: 10 }),
  );
});

test("invalid depths and exclusions are refused before HTTP", async (t) => {
  const root = await directory(t);
  await report(root, "lcov.info");
  const fixture = await server(t);
  for (const maxDepth of [0, -1, 1.5, 33, NaN, Infinity, "2"]) {
    await assert.rejects(discoverCoverageFiles({ root, maxDepth }), TypeError);
    await refused(fixture, { root, maxDepth }, /maxDepth/);
  }
  for (const path of [
    "",
    "/fixtures",
    "fixtures/",
    ".",
    "..",
    "a/./b",
    "a/../b",
    "a//b",
    "a\\b",
    "a\0b",
    "C:/fixtures",
    "a:b",
    null,
    1,
  ]) {
    await assert.rejects(
      discoverCoverageFiles({ root, exclude: [path] }),
      TypeError,
    );
    await refused(fixture, { root, exclude: [path] }, /exclude/);
  }
  for (const invalidExclude of ["fixtures", new Set(["fixtures"]), null, 1]) {
    await assert.rejects(
      discoverCoverageFiles({ root, exclude: invalidExclude }),
      TypeError,
    );
    await refused(fixture, { root, exclude: invalidExclude }, /exclude/);
  }
  // Colons are allowed after the first component, as in report names.
  assert.deepEqual(
    await discoverCoverageFiles({ root, exclude: ["packages/test:fixtures"] }),
    ["lcov.info"],
  );
});

test("50 reports are accepted and 51 reports are refused without truncation or HTTP", async (t) => {
  const root = await directory(t);
  for (let index = 0; index < 50; index += 1)
    await report(root, `${index}.lcov`);
  assert.equal((await discoverCoverageFiles({ root })).length, 50);
  const fixture = await server(t);
  await report(root, "extra/lcov.info");
  const message =
    /more than 50 coverage reports were discovered; use exclude or uploadCoverageFiles/;
  await assert.rejects(
    discoverCoverageFiles({ root }),
    (error) => error instanceof TypeError && message.test(error.message),
  );
  await refused(fixture, { root }, message);
  assert.equal(
    (await discoverCoverageFiles({ root, exclude: ["extra"] })).length,
    50,
  );
});

test("empty discovery is allowed but empty uploads are refused", async (t) => {
  const root = await directory(t);
  await report(root, "unrelated.txt");
  assert.deepEqual(await discoverCoverageFiles({ root }), []);
  const fixture = await server(t);
  await refused(fixture, { root }, /^no coverage reports found in root$/);
});

test("invalid tested SHAs fail before accessing discovery options or disk", async (t) => {
  const fixture = await server(t);
  for (const tested_sha of [
    "main",
    "c".repeat(12),
    "C".repeat(40),
    "g".repeat(40),
    `${sha}\n`,
  ]) {
    await refused(
      fixture,
      { root: "/missing-proofline-coverage-root", tested_sha },
      /full 40-character/,
    );
    await assert.rejects(
      fixture.client.uploadCoverageDirectory(parameters, {
        tested_sha,
        get root() {
          return assert.fail("invalid SHA must not start discovery");
        },
      }),
      (error) =>
        error instanceof TypeError && /full 40-character/.test(error.message),
    );
  }
  assert.equal(fixture.calls.length, 0);
});

test("discovered reports retain UTF-8, report-name and 30 MiB validations", async (t) => {
  const root = await directory(t);
  const fixture = await server(t);
  await report(root, "coverage.xml", Buffer.from([0xff]));
  await refused(fixture, { root }, /coverage.xml is not UTF-8 text/);
  await writeFile(join(root, "coverage.xml"), "");
  await truncate(join(root, "coverage.xml"), 30 * 1024 * 1024 + 1);
  await refused(fixture, { root }, /30 MiB/);
  // JSON escaping can exceed the body limit even when report bytes do not.
  await writeFile(join(root, "coverage.xml"), "\n".repeat(16 * 1024 * 1024));
  await refused(fixture, { root }, /30 MiB/);
  await rm(join(root, "coverage.xml"));
  if (process.platform !== "win32") {
    await report(root, "invalid:name.lcov");
    await refused(fixture, { root }, /relative path inside root/);
  }
});

test("missing roots and file roots preserve filesystem error codes", async (t) => {
  const root = await directory(t);
  await report(root, "lcov.info");
  const fixture = await server(t);
  for (const [path, code] of [
    [join(root, "missing"), "ENOENT"],
    [join(root, "lcov.info"), "ENOTDIR"],
  ]) {
    await assert.rejects(discoverCoverageFiles({ root: path }), { code });
    await assert.rejects(
      fixture.client.uploadCoverageDirectory(parameters, {
        root: path,
        tested_sha: sha,
      }),
      { code },
    );
  }
  assert.equal(fixture.calls.length, 0);
});

test("directory uploads snapshot target parameters and upload inputs before async I/O", async (t) => {
  const root = await directory(t);
  await report(root, "lcov.info");
  const fixture = await server(t);
  const mutableParams = { path: { org_id: orgId, repo_id: repoId } };
  const mutableUpload = { root, tested_sha: sha };
  const pending = fixture.client.uploadCoverageDirectory(
    mutableParams,
    mutableUpload,
  );
  mutableParams.path.org_id = "00000000-0000-7000-8000-000000000099";
  mutableParams.path.repo_id = "00000000-0000-7000-8000-000000000098";
  mutableUpload.tested_sha = "d".repeat(40);
  mutableUpload.root = "/mutated-root";
  await pending;
  assert.equal(fixture.calls.length, 1);
  assert.equal(
    fixture.calls[0].url,
    `/api/v1/organizations/${orgId}/repositories/${repoId}/coverage-reports`,
  );
  assert.equal(JSON.parse(fixture.calls[0].body).tested_sha, sha);
});
