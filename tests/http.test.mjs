import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  cp,
  mkdtemp,
  readFile,
  rm,
  truncate,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspect } from "node:util";
import {
  ProoflineClient,
  ProoflineError,
  renderReviewMarkdown,
  renderWalkthroughMarkdown,
  SecretToken,
} from "../dist/index.js";
import contract from "../openapi.public.json" with { type: "json" };
import metadata from "../package.json" with { type: "json" };

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const reviewPath =
  "/orgs/by-id/AAAAAAAAcACAAAAAAAAAAQ/reviews/AAAAAAAAcACAAAAAAAAAAg";
const assessmentId = "00000000-0000-7000-8000-000000000003";
const repoId = "00000000-0000-7000-8000-000000000004";
const findingId = "00000000-0000-7000-8000-000000000005";
const token = "plp_customer_canary_3331";
const responseCanary = "private-finding-body-canary-3331";
// Allow a busy worker to receive the status or review before the deadline.
const responseTimeoutMs = 2_000;

async function server(t, handler) {
  const calls = [];
  const http = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      userAgent: request.headers["user-agent"],
      contentType: request.headers["content-type"],
      body: Buffer.concat(chunks).toString("utf8"),
      at: performance.now(),
    });
    handler(request, response, calls);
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
  return { baseUrl: `http://127.0.0.1:${http.address().port}`, calls };
}

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

// Construct the wire text directly: JSON.stringify has its own call-stack limit.
function deeplyNestedProblem(kind, depth = 15_000) {
  if (kind === "object")
    return (
      '{"child":'.repeat(depth) + JSON.stringify(token) + "}".repeat(depth)
    );
  return "[".repeat(depth) + JSON.stringify(token) + "]".repeat(depth);
}

test("deeply nested problem extensions preserve the HTTP problem", async (t) => {
  for (const kind of ["object", "array"]) {
    await t.test(kind, async (t) => {
      const fixture = await server(t, (_request, response) => {
        response.writeHead(403, { "Content-Type": "application/problem+json" });
        response.end(
          `{"title":"forbidden","detail":${JSON.stringify(`refused ${token}`)},` +
            `"code":"private_beta_required","extension":${deeplyNestedProblem(kind)}}`,
        );
      });
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.status, 403);
          assert.equal(error.title, "forbidden");
          assert.equal(error.detail, "refused [redacted]");
          assert.equal(error.code, "private_beta_required");
          return true;
        },
      );
      assert.equal(fixture.calls.length, 1);
    });
  }
});

test("deeply nested problem refusal metadata stays redacted without prototype mutation", async (t) => {
  const depth = 15_000;
  const fixture = await server(t, (_request, response) => {
    response.writeHead(400, { "Content-Type": "application/problem+json" });
    response.end(
      '{"title":"invalid request","detail":"not created","repository_name":"api",' +
        '"refusal":{"reason":"NO_LINKED_ENVIRONMENT",' +
        `"__proto__":{"secret":${JSON.stringify(token)}},` +
        `"extension":${deeplyNestedProblem("object", depth)}}}`,
    );
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  await assert.rejects(
    client.requestReview({
      path: { org_id: orgId, repo_id: repoId, number: 12 },
    }),
    (error) => {
      assert(error instanceof ProoflineError);
      assert.equal(error.status, 400);
      assert.equal(error.refusal.reason, "NO_LINKED_ENVIRONMENT");
      assert.equal(Object.getPrototypeOf(error.refusal), Object.prototype);
      assert(Object.hasOwn(error.refusal, "__proto__"));
      assert.equal(
        Object.getOwnPropertyDescriptor(error.refusal, "__proto__").value
          .secret,
        "[redacted]",
      );
      let leaf = error.refusal.extension;
      for (let i = 0; i < depth; i += 1) leaf = leaf.child;
      assert.equal(leaf, "[redacted]");
      assert(!inspect(error).includes(token));
      return true;
    },
  );
});

test("deeply nested problem extensions do not prevent a permitted GET retry", async (t) => {
  const fixture = await server(t, (_request, response, calls) => {
    if (calls.length > 1) return json(response, 200, review());
    response.writeHead(429, {
      "Content-Type": "application/problem+json",
      "Retry-After": "0",
    });
    response.end(
      `{"title":"rate limited","extension":${deeplyNestedProblem("array")}}`,
    );
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const result = await client.getReview({
    path: { org_id: orgId, review_id: reviewId },
  });
  assert.equal(result.id, reviewId);
  assert.equal(fixture.calls.length, 2);
});

function assessment(status = "COMPLETED") {
  return {
    id: assessmentId,
    environment_display_name: "production",
    status,
    domains: [],
    findings: [],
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

function codeAssessment(status = "COMPLETED") {
  return {
    id: findingId,
    status,
    head_commit_sha: "a".repeat(40),
    base_commit_sha: "b".repeat(40),
    findings: [],
    incompleteness_kind: null,
  };
}

test("generated methods use the authenticated token surface and preserve server errors", async (t) => {
  const reviewUrl = `/v2/orgs/${orgId}/repos/${repoId}/pulls/12/reviews`;
  const requested = {
    review_id: reviewId,
    run_number: 7,
    existing: true,
    automatic_reviews_paused: true,
  };
  const parameters = {
    path: { org_id: orgId, repo_id: repoId, number: 12 },
  };
  const fixture = await server(t, (request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`)
      return json(response, 401, {
        title: "unauthorized",
        status: 401,
        detail: "the token is revoked",
      });
    if (request.url.includes("foreign-org"))
      return json(response, 404, {
        type: "https://proofline.test/problems/not-found",
        status: 200,
        detail: responseCanary,
      });
    if (request.url.includes("/repositories/source?"))
      return json(response, 200, {
        repository_id: repoId,
        host: "git.example.org:8443",
        provider: "gitlab",
        object_id: "17",
        full_name: "group/subgroup/project",
        permalink: `/api/v1/organizations/${orgId}/repositories/source?repository_id=${repoId}`,
      });
    return json(
      response,
      200,
      request.url.includes("/reviews?")
        ? {
            items: [],
            truncated: false,
            next_cursor: null,
            filters: { repositories: [], environments: [], authors: [] },
          }
        : request.url.endsWith("/routing")
          ? { status: "NOT_RECORDED" }
          : request.url === reviewUrl
            ? requested
            : { id: reviewId },
    );
  });
  const client = new ProoflineClient({
    baseUrl: fixture.baseUrl,
    token: new SecretToken(token),
  });
  await client.listReviews({
    path: { org_id: orgId },
    query: { limit: 2, search: "owner/repo" },
  });
  await client.listPullRequestReviews({
    path: { org_id: orgId, repository: "repo", pull_request_number: 12 },
  });
  await client.getPullRequestReview({
    path: {
      org_id: orgId,
      repository: "repo",
      pull_request_number: 12,
      run_number: 2,
    },
  });
  await client.getDeploymentReview({
    path: { org_id: orgId, public_key: "deploy-key" },
  });
  await client.getReview({ path: { org_id: orgId, review_id: reviewId } });
  assert.equal(
    (
      await client.getReviewRouting({
        path: { org_id: orgId, review_id: reviewId },
      })
    ).status,
    "NOT_RECORDED",
  );
  await client.getAssessment({
    path: { org_id: orgId, review_id: reviewId, assessment_id: assessmentId },
  });
  await client.getFinding({ path: { org_id: orgId, finding_id: findingId } });
  await client.getReviewGuidance({ path: { org_id: orgId, repo_id: repoId } });
  await client.listRepositories({ path: { org_id: orgId } });
  const source = await client.resolveSourceRepository({
    path: { org_id: orgId },
    query: {
      provider: "gitlab",
      host: "git.example.org:8443",
      object_id: "17",
    },
  });
  assert.equal(source.repository_id, repoId);
  assert.equal(source.full_name, "group/subgroup/project");
  assert.deepEqual(await client.requestReview(parameters), requested);
  await client.rerunReview({ path: { org_id: orgId, review_id: reviewId } });
  assert.deepEqual(
    fixture.calls.map(({ method, url }) => [method, url]),
    [
      [
        "GET",
        `/api/v1/organizations/${orgId}/reviews?limit=2&search=owner%2Frepo`,
      ],
      ["GET", `/api/v1/organizations/${orgId}/reviews/pr/repo/12`],
      ["GET", `/api/v1/organizations/${orgId}/reviews/pr/repo/12/runs/2`],
      ["GET", `/api/v1/organizations/${orgId}/reviews/deployments/deploy-key`],
      ["GET", `/api/v1/organizations/${orgId}/reviews/${reviewId}`],
      ["GET", `/api/v1/organizations/${orgId}/reviews/${reviewId}/routing`],
      [
        "GET",
        `/api/v1/organizations/${orgId}/reviews/${reviewId}/assessments/${assessmentId}`,
      ],
      ["GET", `/api/v1/organizations/${orgId}/findings/${findingId}`],
      [
        "GET",
        `/api/v1/organizations/${orgId}/repositories/${repoId}/review-guidance`,
      ],
      ["GET", `/api/v1/organizations/${orgId}/repository-names`],
      [
        "GET",
        `/api/v1/organizations/${orgId}/repositories/source?provider=gitlab&host=git.example.org%3A8443&object_id=17`,
      ],
      ["POST", reviewUrl],
      ["POST", `/api/v1/organizations/${orgId}/reviews/${reviewId}/rerun`],
    ],
  );
  assert(
    fixture.calls.every(
      (call) =>
        call.authorization === `Bearer ${token}` &&
        call.userAgent === `proofline-typescript/${metadata.version}` &&
        call.contentType === undefined &&
        call.body === "",
    ),
  );
  for (const body of [{}, { mode: "EXISTING_OR_NEW" }, { mode: "FULL" }]) {
    assert.deepEqual(await client.requestReview(parameters, body), requested);
    const call = fixture.calls.at(-1);
    assert.equal(call.method, "POST");
    assert.equal(call.url, reviewUrl);
    assert.equal(call.contentType, "application/json");
    assert.equal(call.body, JSON.stringify(body));
    assert.equal(call.authorization, `Bearer ${token}`);
  }
  assert.deepEqual(await client.requestReview(parameters), requested);
  assert.equal(fixture.calls.at(-1).contentType, undefined);
  assert.equal(fixture.calls.at(-1).body, "");
  await assert.rejects(
    client.getReview({ path: { org_id: "foreign-org", review_id: reviewId } }),
    (error) => {
      assert(error instanceof ProoflineError);
      assert.equal(error.status, 404);
      assert.equal(error.detail, responseCanary);
      assert.equal(error.type, "https://proofline.test/problems/not-found");
      for (const value of [
        String(error),
        inspect(error),
        JSON.stringify(error),
        inspect(client),
        inspect(new SecretToken(token)),
      ]) {
        assert(!value.includes(token) && !value.includes(responseCanary));
      }
      return true;
    },
  );
  const revoked = new ProoflineClient({
    baseUrl: fixture.baseUrl,
    token: "revoked-token",
  });
  await assert.rejects(
    revoked.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => error.status === 401 && error.detail === "the token is revoked",
  );
  const refusalStart = fixture.calls.length;
  await assert.rejects(
    client.requestReview(
      { path: { org_id: "foreign-org", repo_id: repoId, number: 12 } },
      { mode: "FULL" },
    ),
    (error) => error instanceof ProoflineError && error.status === 404,
  );
  assert.equal(fixture.calls.length - refusalStart, 1);
  assert.equal(fixture.calls.at(-1).body, '{"mode":"FULL"}');
  const nonFiniteStart = fixture.calls.length;
  for (const number of [Number.NaN, Infinity, -Infinity]) {
    await assert.rejects(
      client.requestReview({
        path: { org_id: orgId, repo_id: repoId, number },
      }),
      (error) =>
        error instanceof TypeError && /finite numbers/.test(error.message),
    );
  }
  assert.equal(fixture.calls.length, nonFiniteStart);
});

test("coverage uploads preserve the tested commit, report text and server refusals", async (t) => {
  const body = {
    tested_sha: "c".repeat(40),
    reports: [
      {
        name: "web/lcov.info",
        content: "SF:src/app.ts\nDA:1,1\nend_of_record\n",
      },
      {
        name: "go/coverage.out",
        content: "mode: set\nexample/main.go:1.1,1.2 1 0\n",
      },
    ],
  };
  const parameters = { path: { org_id: orgId, repo_id: repoId } };
  const recorded = {
    report_id: findingId,
    tested_sha: body.tested_sha,
    created: true,
    formats: ["LCOV", "GO_PROFILE"],
    instrumented_lines: 2,
    covered_lines: 1,
  };
  let status = 201;
  const fixture = await server(t, (_request, response) => {
    if (status < 400) {
      return json(response, status, { ...recorded, created: status === 201 });
    }
    return json(
      response,
      status,
      { title: "coverage upload refused", status, detail: responseCanary },
      { "Content-Type": "application/problem+json" },
    );
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const resultStatus of [201, 200]) {
    status = resultStatus;
    assert.deepEqual(await client.uploadCoverageReports(parameters, body), {
      ...recorded,
      created: status === 201,
    });
  }
  for (const refusalStatus of [422, 403, 404]) {
    status = refusalStatus;
    const before = fixture.calls.length;
    await assert.rejects(
      client.uploadCoverageReports(parameters, body),
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, status);
        assert.equal(error.detail, responseCanary);
        assert.equal(error.title, "coverage upload refused");
        assert.equal(error.refusal, undefined);
        return true;
      },
    );
    assert.equal(fixture.calls.length - before, 1);
  }
  for (const call of fixture.calls) {
    assert.equal(call.method, "POST");
    assert.equal(
      call.url,
      `/api/v1/organizations/${orgId}/repositories/${repoId}/coverage-reports`,
    );
    assert.equal(call.authorization, `Bearer ${token}`);
    assert.equal(call.contentType, "application/json");
    assert.deepEqual(JSON.parse(call.body), body);
  }
});

test("coverage file uploads send report text as written under relative names", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "proofline-coverage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lcov = "﻿SF:src/app.ts\r\nDA:1,1\r\nend_of_record\r\n";
  const go = "mode: set\nexample/main.go:1.1,1.2 1 0\n";
  await writeFile(join(root, "lcov.info"), lcov);
  await writeFile(join(root, "go.out"), go);
  const fixture = await server(t, (_request, response) =>
    json(response, 201, {
      report_id: findingId,
      tested_sha: "c".repeat(40),
      created: true,
      formats: ["LCOV", "GO_PROFILE"],
      instrumented_lines: 2,
      covered_lines: 1,
    }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const parameters = { path: { org_id: orgId, repo_id: repoId } };
  const result = await client.uploadCoverageFiles(parameters, {
    tested_sha: "c".repeat(40),
    root,
    files: [
      "lcov.info",
      { path: join(root, "go.out"), name: "go/coverage:nightly.out" },
    ],
  });
  assert.equal(result.created, true);
  assert.equal(fixture.calls.length, 1);
  assert.equal(
    fixture.calls[0].url,
    `/api/v1/organizations/${orgId}/repositories/${repoId}/coverage-reports`,
  );
  assert.deepEqual(JSON.parse(fixture.calls[0].body), {
    tested_sha: "c".repeat(40),
    reports: [
      { name: "lcov.info", content: lcov },
      { name: "go/coverage:nightly.out", content: go },
    ],
  });
});

test("coverage file uploads refuse locally what the server would refuse", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "proofline-coverage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "lcov.info"), "SF:a.ts\nend_of_record\n");
  await writeFile(join(root, "report.gz"), Buffer.from([0x1f, 0x8b, 0xff]));
  await writeFile(join(root, "huge.info"), "");
  await truncate(join(root, "huge.info"), 30 * 1024 * 1024 + 1);
  const fixture = await server(t, (_request, response) =>
    json(response, 500, {}),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const parameters = { path: { org_id: orgId, repo_id: repoId } };
  const sha = "c".repeat(40);
  const refusals = [
    [{ tested_sha: "main", files: ["lcov.info"] }, /full 40-character/],
    [{ tested_sha: "c".repeat(12), files: ["lcov.info"] }, /full 40-character/],
    [
      { tested_sha: sha.toUpperCase(), files: ["lcov.info"] },
      /full 40-character/,
    ],
    [{ tested_sha: sha, files: [] }, /1 to 50/],
    [{ tested_sha: sha, files: Array(51).fill("lcov.info") }, /1 to 50/],
    [
      { tested_sha: sha, files: ["lcov.info", { path: "lcov.info" }] },
      /unique/,
    ],
    [
      {
        tested_sha: sha,
        files: [
          join(root, "unit", "lcov.info"),
          { path: "other.info", name: "unit/lcov.info" },
        ],
      },
      /^duplicate coverage report name "unit\/lcov\.info"\. Pass \{ path, name \} with a unique name\.$/,
    ],
    [
      {
        tested_sha: sha,
        files: [
          { path: "a.info", name: "later.info" },
          { path: "b.info", name: 'test"run.info' },
          { path: "c.info", name: 'test"run.info' },
          { path: "d.info", name: "later.info" },
        ],
      },
      /^duplicate coverage report name "test\\"run\.info"\. Pass \{ path, name \} with a unique name\.$/,
    ],
    [
      { tested_sha: sha, files: ["lcov.info", "lcov.info", "../bad.info"] },
      /inside root/,
    ],
    [
      { tested_sha: sha, files: [join(tmpdir(), "outside.info")] },
      /inside root/,
    ],
    [
      { tested_sha: sha, files: [{ path: "lcov.info", name: "/abs.info" }] },
      /inside root/,
    ],
    [
      {
        tested_sha: sha,
        files: [{ path: "lcov.info", name: "C:/coverage/lcov.info" }],
      },
      /inside root/,
    ],
    [
      {
        tested_sha: sha,
        files: [{ path: "lcov.info", name: "report\0.info" }],
      },
      /inside root/,
    ],
    [
      { tested_sha: sha, files: [{ path: "lcov.info", name: "a/../b.info" }] },
      /inside root/,
    ],
    [{ tested_sha: sha, files: ["report.gz"] }, /report\.gz is not UTF-8/],
    [{ tested_sha: sha, files: ["huge.info"] }, /30 MiB/],
  ];
  for (const [upload, message] of refusals) {
    await assert.rejects(
      client.uploadCoverageFiles(parameters, { root, ...upload }),
      (error) => error instanceof TypeError && message.test(error.message),
    );
    assert.equal(fixture.calls.length, 0);
  }
  await assert.rejects(
    client.uploadCoverageFiles(parameters, {
      tested_sha: sha,
      root,
      files: ["absent.info"],
    }),
    { code: "ENOENT" },
  );
  assert.equal(fixture.calls.length, 0);
});

test("coverage file uploads refuse invalid path UUIDs before reading files", async (t) => {
  const fixture = await server(t, (_request, response) =>
    json(response, 500, {}),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  // Reading this file would reject with ENOENT instead of a TypeError.
  const upload = {
    tested_sha: "c".repeat(40),
    root: join(tmpdir(), "proofline-coverage-absent"),
    files: ["absent.info"],
  };
  const invalid = [undefined, null, "", "..", "not-a-uuid", `${orgId}/..`, 7];
  const cases = [
    [undefined, "path.org_id"],
    [{}, "path.org_id"],
    [{ path: {} }, "path.org_id"],
    ...invalid.flatMap((value) => [
      [{ path: { org_id: value, repo_id: repoId } }, "path.org_id"],
      [{ path: { org_id: orgId, repo_id: value } }, "path.repo_id"],
    ]),
  ];
  for (const [parameters, field] of cases) {
    await assert.rejects(client.uploadCoverageFiles(parameters, upload), {
      name: "TypeError",
      message: `${field} must be a UUID string`,
    });
  }
  assert.equal(fixture.calls.length, 0);
});

test("review reads preserve summaries, withheld prose and exact code identity", async (t) => {
  const summary = {
    head_sha: "a".repeat(40),
    base_sha: "b".repeat(40),
    files: [
      {
        path: "src/new.ts",
        previous_path: "src/old.ts",
        status: "renamed",
        additions: 3,
        deletions: 1,
        depth: "STANDARD",
      },
    ],
    route: "SHORT",
    prose_outcome: "PUBLISHED",
    prose: {
      headline: "[withheld] <script>literal text</script>",
      paragraphs: ["Moves the request handler."],
      notable_paths: ["src/new.ts"],
    },
  };
  let body;
  const fixture = await server(t, (request, response) => {
    assert.equal(request.method, "GET");
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    json(response, 200, body);
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const value of [undefined, null, summary, { ...summary, prose: null }]) {
    body = {
      ...review(),
      head_commit_sha: "a".repeat(40),
      base_commit_sha: "b".repeat(40),
    };
    if (value !== undefined) body.change_summary = value;
    for (const [method, path] of [
      ["getReview", { org_id: orgId, review_id: reviewId }],
      [
        "getPullRequestReview",
        {
          org_id: orgId,
          repository: "name",
          pull_request_number: 42,
          run_number: 3,
        },
      ],
      ["getDeploymentReview", { org_id: orgId, public_key: "deployment" }],
    ]) {
      const result = await client[method]({ path });
      assert.deepEqual(result.change_summary, value);
      assert.equal(result.head_commit_sha, "a".repeat(40));
      assert.equal(result.base_commit_sha, "b".repeat(40));
      assert.equal(result.publication, "WITHHELD");
      assert.equal(
        Object.hasOwn(result, "change_summary"),
        value !== undefined,
      );
    }
  }
});

test("pull request review reads reject a repository path before any request", async (t) => {
  const fixture = await server(t, (_request, response) =>
    json(response, 200, { items: [], truncated: false, next_cursor: null }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const repository of ["owner/repo", "group/sub/project"]) {
    const path = { org_id: orgId, repository, pull_request_number: 12 };
    for (const call of [
      () => client.listPullRequestReviews({ path }),
      () => client.getPullRequestReview({ path: { ...path, run_number: 2 } }),
      () => client.iterPullRequestReviews({ path }).next(),
    ])
      await assert.rejects(call, (error) => {
        assert(error instanceof TypeError);
        assert.match(error.message, /leaf repository name/);
        assert.match(error.message, /query\.repository/);
        assert.match(error.message, /getReview/);
        return true;
      });
  }
  assert.equal(fixture.calls.length, 0);
  await client.listPullRequestReviews({
    path: { org_id: orgId, repository: "project", pull_request_number: 12 },
    query: { repository: repoId },
  });
  assert.deepEqual(
    fixture.calls.map(({ url }) => url),
    [
      `/api/v1/organizations/${orgId}/reviews/pr/project/12?repository=${repoId}`,
    ],
  );
});

test("reads honor bounded Retry-After and mutations make one attempt", async (t) => {
  let forcedHeader;
  const fixture = await server(t, (request, response, calls) => {
    const permanent = request.url.includes("permanent");
    const unavailable = request.url.includes("unavailable");
    if (
      permanent ||
      unavailable ||
      calls.length === 1 ||
      forcedHeader !== undefined ||
      request.method === "POST"
    )
      return json(
        response,
        unavailable ? 503 : 429,
        { detail: responseCanary },
        {
          "Retry-After":
            forcedHeader ??
            (permanent || unavailable || request.method === "POST" ? "0" : "2"),
        },
      );
    return json(response, 200, { id: reviewId });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  await client.getReview({ path: { org_id: orgId, review_id: reviewId } });
  assert(fixture.calls[1].at - fixture.calls[0].at >= 1900);
  for (const [id, status] of [
    ["permanent", 429],
    ["unavailable", 503],
  ]) {
    const before = fixture.calls.length;
    await assert.rejects(
      client.getReview({ path: { org_id: orgId, review_id: id } }),
      (error) => error instanceof ProoflineError && error.status === status,
    );
    assert.equal(fixture.calls.length - before, 4);
    const mutationStart = fixture.calls.length;
    await assert.rejects(
      client.rerunReview({ path: { org_id: orgId, review_id: id } }),
      (error) => error instanceof ProoflineError && error.status === status,
    );
    assert.equal(fixture.calls.length - mutationStart, 1);
    const fullStart = fixture.calls.length;
    await assert.rejects(
      client.requestReview(
        { path: { org_id: orgId, repo_id: id, number: 12 } },
        { mode: "FULL" },
      ),
      (error) => error instanceof ProoflineError && error.status === status,
    );
    assert.equal(fixture.calls.length - fullStart, 1);
    assert.equal(fixture.calls.at(-1).body, '{"mode":"FULL"}');
  }
  for (const date of [
    "Sun, 06 Nov 1994 08:49:37 GMT",
    "Sunday, 06-Nov-94 08:49:37 GMT",
    "Sun Nov  6 08:49:37 1994",
  ]) {
    forcedHeader = date;
    const before = fixture.calls.length;
    await assert.rejects(
      client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
      (error) => error instanceof ProoflineError && error.status === 429,
    );
    assert.equal(fixture.calls.length - before, 4);
  }
  const future = new Date(Date.UTC(new Date().getUTCFullYear() + 40, 10, 6));
  const futureWeekday = new Intl.DateTimeFormat("en", {
    weekday: "long",
    timeZone: "UTC",
  }).format(future);
  for (const header of [
    "-1",
    "1.5",
    "not-a-date",
    "Sun, 32 Nov 1994 08:49:37 GMT",
    "Mon, 06 Nov 1994 08:49:37 GMT",
    "61",
    `${futureWeekday}, 06-Nov-${String(future.getUTCFullYear()).slice(-2)} 00:00:00 GMT`,
  ]) {
    forcedHeader = header;
    const before = fixture.calls.length;
    await assert.rejects(
      client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
      (error) => error instanceof ProoflineError && error.status === 429,
    );
    assert.equal(fixture.calls.length - before, 1);
  }
});

const invalidUtf8Body = Buffer.concat([
  Buffer.from(`<html>${responseCanary} ${token}`),
  Buffer.from([0xff]),
  Buffer.from("</html>"),
]);

const refusalBodies = [
  ["empty", "", "application/json"],
  ["HTML", `<html>${responseCanary} ${token}</html>`, "text/html"],
  ["invalid UTF-8", invalidUtf8Body, "text/html"],
  [
    "malformed JSON",
    `{"detail":"${responseCanary} ${token}`,
    "application/json",
  ],
];

test("reads retry undecodable refusals before decoding success", async (t) => {
  for (const status of [429, 503]) {
    for (const [name, body, contentType] of refusalBodies) {
      await t.test(`${status} ${name}`, async (t) => {
        const fixture = await server(t, (_, response, calls) => {
          if (calls.length === 1) {
            response.writeHead(status, {
              "Content-Type": contentType,
              "Retry-After": "0",
            });
            return response.end(body);
          }
          json(response, 200, review());
        });
        const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
        assert.equal(
          (
            await client.getReview({
              path: { org_id: orgId, review_id: reviewId },
            })
          ).id,
          reviewId,
        );
        assert.equal(fixture.calls.length, 2);
      });
    }
  }
});

const refusalVariants = contract.components.schemas.RunNowRefusalView.oneOf.map(
  (variant) => {
    const view = { reason: variant.properties.reason.const };
    for (const name of variant.required) {
      if (name === "environment")
        view.environment = {
          id: assessmentId,
          external_key: "production",
          display_name: `${responseCanary} ${token}`,
          status: "PENDING",
        };
      else if (name === "detail") view.detail = `configuration names ${token}`;
    }
    return view;
  },
);

function refused(view) {
  return {
    title: "invalid request",
    status: 400,
    detail: `nothing was created for ${token}`,
    repository_name: "api",
    refusal: view,
  };
}

const reviewRequests = [
  (client, path) => client.requestReview({ path: { ...path, number: 12 } }),
  (client, path) =>
    client.requestPatchReview(
      { path },
      { base_commit_sha: "b".repeat(40), patch: "diff --git a/x b/x\n" },
    ),
  (client, path) =>
    client.requestFileReview(
      { path },
      { commit_sha: "c".repeat(40), paths: ["src/app.ts"] },
    ),
  (client, path) =>
    client.requestCommitReview(
      { path },
      { base_commit_sha: "b".repeat(40), head_commit_sha: "c".repeat(40) },
    ),
  (client, path) => client.requestScan({ path }, {}),
];

test("review requests return each documented refusal", async (t) => {
  let body;
  const fixture = await server(t, (_request, response) =>
    json(response, 400, body, { "Content-Type": "application/problem+json" }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = { org_id: orgId, repo_id: repoId };
  for (const view of refusalVariants) {
    body = refused(view);
    for (const request of reviewRequests) {
      await assert.rejects(request(client, path), (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, 400);
        assert.equal(error.type, "about:blank");
        assert.equal(error.title, "invalid request");
        assert.equal(error.detail, "nothing was created for [redacted]");
        assert.equal(error.repositoryName, "api");
        assert.equal(error.refusal?.reason, view.reason);
        assert(!JSON.stringify(error.refusal).includes(token));
        if (view.environment)
          assert.equal(
            error.refusal.environment.display_name,
            `${responseCanary} [redacted]`,
          );
        for (const diagnostic of [
          inspect(error),
          String(error),
          JSON.stringify(error),
        ]) {
          assert(!diagnostic.includes(responseCanary));
          assert(!diagnostic.includes(token));
        }
        return true;
      });
    }
  }
  assert.equal(
    fixture.calls.length,
    refusalVariants.length * reviewRequests.length,
  );
});

test("a malformed refusal keeps the fixed SDK problem type", async (t) => {
  const { detail: _, ...withoutDetail } = refused({
    reason: "NO_LINKED_ENVIRONMENT",
  });
  const malformed = [
    refused({ reason: "NOT_A_DOCUMENTED_REASON" }),
    refused({ reason: "ENVIRONMENT_REVIEWS_OFF" }),
    refused("NO_LINKED_ENVIRONMENT"),
    { ...refused({ reason: "NO_LINKED_ENVIRONMENT" }), repository_name: 7 },
    withoutDetail,
    refused({
      reason: "INVALID_DELIVERY_CONFIGURATION",
      detail: 7,
      environment: 7,
    }),
    refused({
      reason: "INVALID_DELIVERY_CONFIGURATION",
      detail: "d",
      environment: 7,
    }),
    refused({
      reason: "ENVIRONMENT_NOT_READY",
      environment: {
        id: assessmentId,
        external_key: "production",
        display_name: "Production",
        status: "PENDING",
      },
      status_detail: 7,
    }),
  ];
  let body;
  const fixture = await server(t, (_request, response) =>
    json(response, 400, body),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const value of malformed) {
    body = value;
    await assert.rejects(
      reviewRequests[3](client, { org_id: orgId, repo_id: repoId }),
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, 400);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        assert.equal(error.title, "invalid request");
        assert.equal(error.refusal, undefined);
        assert.equal(error.repositoryName, undefined);
        assert(!error.detail.includes(token));
        return true;
      },
    );
  }
});

test("a credit refusal keeps the server problem", async (t) => {
  let body;
  const fixture = await server(t, (_request, response) =>
    json(response, 402, body, { "Content-Type": "application/problem+json" }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = { org_id: orgId, repo_id: repoId };
  const views = [
    { reason: "OUT_OF_CREDITS" },
    { reason: "PLAN_CREDITS_SPENT", resets: "2026-12-01T00:00:00Z" },
  ];
  for (const view of views) {
    body = {
      title: "payment required",
      status: 402,
      detail: `credits cannot pay for ${token}`,
      repository_name: "api",
      refusal: view,
    };
    for (const request of reviewRequests) {
      await assert.rejects(request(client, path), (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, 402);
        assert.equal(error.type, "about:blank");
        assert.equal(error.title, "payment required");
        assert.equal(error.detail, "credits cannot pay for [redacted]");
        assert.equal(error.refusal, undefined);
        assert.equal(error.repositoryName, undefined);
        return true;
      });
    }
  }
  assert.equal(fixture.calls.length, views.length * reviewRequests.length);
});

test("a refusal exposes the problem code only when it is a string", async (t) => {
  let body;
  const fixture = await server(t, (_request, response) =>
    json(response, 403, body, { "Content-Type": "application/problem+json" }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = { org_id: orgId, repo_id: repoId };
  const cases = [
    [{ code: "private_beta_required" }, "private_beta_required"],
    [{}, undefined],
    [{ code: 403 }, undefined],
  ];
  for (const [extra, code] of cases) {
    body = {
      title: "forbidden",
      status: 403,
      detail: "Agentic QA is in private beta. Ask for access in Settings.",
      ...extra,
    };
    await assert.rejects(reviewRequests[0](client, path), (error) => {
      assert(error instanceof ProoflineError);
      assert.equal(error.status, 403);
      assert.equal(error.type, "about:blank");
      assert.equal(error.title, "forbidden");
      assert.equal(error.code, code);
      return true;
    });
  }
  assert.equal(fixture.calls.length, cases.length);
});

test("configuration reads keep legacy bodies and expose revisions in companion methods", async (t) => {
  const canonical = { revision: "body-revision", overrides: {}, effective: {} };
  const explained = { ...canonical, explain: {} };
  const etag = '"transport-revision"';
  const { baseUrl, calls } = await server(t, (request, response) => {
    const explain = new URL(request.url, "http://localhost").searchParams.get(
      "explain",
    );
    if (explain === "true") return json(response, 200, explained);
    return json(response, 200, canonical, { ETag: etag });
  });
  const client = new ProoflineClient({
    baseUrl,
    token: new SecretToken(token),
  });
  const operations = [
    {
      legacy: "getConfig",
      companion: "getConfigWithRevision",
      path: { org_id: orgId },
      url: `/v2/orgs/${orgId}/config`,
    },
    {
      legacy: "getRepoConfig",
      companion: "getRepoConfigWithRevision",
      path: { org_id: orgId, repo_id: repoId },
      url: `/v2/orgs/${orgId}/repos/${repoId}/config`,
    },
  ];

  for (const { legacy, companion, path, url } of operations) {
    for (const explain of [false, true]) {
      const parameters = { path, query: { explain } };
      const body = explain ? explained : canonical;
      const count = calls.length;
      assert.deepEqual(await client[legacy](parameters), body);
      assert.deepEqual(
        calls.slice(count).map(({ method, url }) => [method, url]),
        [["GET", `${url}?explain=${explain}`]],
      );
      assert.deepEqual(await client[companion](parameters), {
        body,
        etag: explain ? null : etag,
      });
      assert.deepEqual(
        calls.slice(count + 1).map(({ method, url }) => [method, url]),
        [["GET", `${url}?explain=${explain}`]],
      );
    }
  }
});

test("schema reads keep the body and expose the ETag", async (t) => {
  const body = { registry_revision: "revision", settings: [] };
  const etag = '"registry-current"';
  const validators = [];
  const { baseUrl } = await server(t, (request, response) => {
    validators.push(request.headers["if-none-match"]);
    json(response, 200, body, { ETag: etag });
  });
  const client = new ProoflineClient({
    baseUrl,
    token: new SecretToken(token),
  });
  const path = { org_id: orgId };
  assert.deepEqual(await client.getConfigurationSchema({ path }), body);
  assert.deepEqual(
    await client.getConfigurationSchemaWithRevision({
      path,
      header: { "If-None-Match": '"old"' },
    }),
    { body, etag },
  );
  assert.deepEqual(validators, [undefined, '"old"']);
});

test("a matching schema validator returns the not-modified result", async (t) => {
  const body = { registry_revision: "revision", settings: [] };
  const etag = '"registry-current"';
  const { baseUrl, calls } = await server(t, (request, response) => {
    if (request.headers["if-none-match"] === etag)
      response.writeHead(304, { ETag: etag }).end();
    else json(response, 200, body, { ETag: etag });
  });
  const client = new ProoflineClient({ baseUrl, token });
  const path = { org_id: orgId };
  const read = (validator) =>
    client.getConfigurationSchemaWithRevision({
      path,
      header: { "If-None-Match": validator },
    });
  assert.deepEqual(await client.getConfigurationSchemaWithRevision({ path }), {
    body,
    etag,
  });
  assert.deepEqual(await read(etag), { notModified: true, etag });
  assert.deepEqual(await read('"old"'), { body, etag });
  // The body-only read has no way to say that the body is unchanged.
  await assert.rejects(
    client.getConfigurationSchema({ path, header: { "If-None-Match": etag } }),
    (error) => error instanceof ProoflineError && error.status === 304,
  );
  assert.equal(calls.length, 4);
});

test("only an answered validator is not modified", async (t) => {
  let status;
  const { baseUrl, calls } = await server(t, (_request, response) => {
    const headers = { ETag: '"current"', Location: "/elsewhere" };
    if (status === 304) response.writeHead(status, headers).end();
    else
      json(
        response,
        status,
        { title: "refused", status, detail: "Refused." },
        headers,
      );
  });
  const client = new ProoflineClient({ baseUrl, token });
  const path = { org_id: orgId };
  const header = { "If-None-Match": '"current"' };
  for (const [answer, parameters] of [
    [304, { path }],
    [302, { path, header }],
    [307, { path, header }],
    [403, { path, header }],
    [404, { path, header }],
  ]) {
    status = answer;
    await assert.rejects(
      client.getConfigurationSchemaWithRevision(parameters),
      (error) => error instanceof ProoflineError && error.status === answer,
    );
  }
  assert.equal(calls.length, 5);
});

test("v2 configuration problems expose only typed, redacted extensions", async (t) => {
  // The v2 conventions define these problems before the live OpenAPI does.
  const cases = [
    [
      409,
      "key_owned_by_file",
      {
        key: "review.mode",
        owner: {
          path: `.proofline-${token}.yaml`,
          commit_sha: "a".repeat(40),
          line: 12,
        },
      },
      {
        owner: {
          path: ".proofline.yaml",
          commit_sha: "a".repeat(40),
          line: "12",
        },
      },
    ],
    [
      409,
      "key_locked",
      {
        key: "review.mode",
        owner: { layer: "organization", resource_id: orgId },
      },
      { owner: { layer: "organization" } },
    ],
    [
      422,
      "invalid_configuration",
      {
        errors: [{ key: "review.mode", reason: `${responseCanary} ${token}` }],
      },
      { errors: [{ key: "review.mode", reason: false }] },
    ],
    [
      409,
      "approval_required",
      {
        approval_id: reviewId,
        approval_url: `https://proofline.example/approvals/${reviewId}#${token}`,
        approval_categories: ["automation_policy", "data_delivery"],
      },
      { approval_categories: ["automation_policy", 7] },
    ],
  ];
  let status;
  let body;
  const fixture = await server(t, (_request, response) =>
    json(response, status, body, {
      "Content-Type": "application/problem+json",
    }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const assertProblem = (type, configurationProblem) =>
    assert.rejects(
      client.getFinding({ path: { org_id: orgId, finding_id: findingId } }),
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, status);
        assert.equal(error.type, type);
        assert.equal(error.title, "configuration refused");
        assert.equal(error.detail, `${responseCanary} [redacted]`);
        assert.deepEqual(error.configurationProblem, configurationProblem);
        assert.equal(error.refusal, undefined);
        assert.equal(error.repositoryName, undefined);
        assert.deepEqual(JSON.parse(JSON.stringify(error)), { status });
        for (const diagnostic of [String(error), inspect(error)]) {
          assert(!diagnostic.includes(responseCanary));
          assert(!diagnostic.includes(token));
        }
        return true;
      },
    );
  for (const [httpStatus, name, extensions, malformed] of cases) {
    status = httpStatus;
    const type = `urn:proofline:api:v2:${name}`;
    body = {
      type,
      title: "configuration refused",
      detail: `${responseCanary} ${token}`,
      ...extensions,
      extra: responseCanary,
    };
    const expected = JSON.parse(
      JSON.stringify({ type, ...extensions }).replaceAll(token, "[redacted]"),
    );
    await assertProblem(type, expected);
    body = { ...body, ...malformed };
    await assertProblem("urn:proofline:sdk:invalid-response", undefined);
  }
  body = {
    ...body,
    ...cases.at(-1)[2],
    type: "urn:proofline:api:v2:future_problem",
  };
  await assertProblem(body.type, undefined);
  assert.equal(fixture.calls.length, 2 * cases.length + 1);
});

test("repository file validation retains typed line numbers and notices", async (t) => {
  const type = "urn:proofline:api:v2:invalid_configuration";
  const violation = { key: "strictness", reason: "use a supported value" };
  const notice = { key: "guidance", reason: "trim the value [redacted]" };
  const cases = [
    [
      {
        errors: [{ ...violation, line: 7 }],
        notices: [{ ...notice, reason: `trim the value ${token}`, line: null }],
      },
      {
        errors: [{ ...violation, line: 7 }],
        notices: [{ ...notice, line: null }],
      },
    ],
    [{ errors: [violation] }, { errors: [violation] }],
    [
      { errors: [{ ...violation, line: null }], notices: null },
      { errors: [{ ...violation, line: null }] },
    ],
    [
      {
        errors: [
          { ...violation, line: "7" },
          { ...violation, line: -1 },
        ],
        notices: [
          { ...notice, line: true },
          { key: "guidance", reason: false },
        ],
      },
      { errors: [violation, violation], notices: [notice] },
    ],
  ];
  const fixture = await server(t, (_request, response, calls) =>
    json(
      response,
      422,
      {
        type,
        title: "invalid configuration",
        detail: "edit the file",
        ...cases[calls.length - 1][0],
      },
      { "Content-Type": "application/problem+json" },
    ),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const parameters = { path: { org_id: orgId, repo_id: repoId } };
  const yaml = "version: 2\nstrictness: unknown\n";
  for (const [, expected] of cases) {
    const before = fixture.calls.length;
    await assert.rejects(
      client.validateRepoConfig(parameters, { yaml }),
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, 422);
        assert.equal(error.type, type);
        assert.deepEqual(error.configurationProblem, { type, ...expected });
        assert(!inspect(error).includes(token));
        return true;
      },
    );
    assert.deepEqual(
      fixture.calls
        .slice(before)
        .map(({ method, url, body }) => [method, url, JSON.parse(body)]),
      [["POST", `/v2/orgs/${orgId}/repos/${repoId}/config:validate`, { yaml }]],
    );
  }
});

test("repository file validation declares and decodes access refusals", async (t) => {
  const problems = [
    {
      type: "urn:proofline:api:v2:not_authorized",
      status: 403,
      title: "forbidden",
      detail:
        "validating repository configuration needs write access to acme/project, which this account does not hold on GitHub",
      code: "repository_write_access_required",
    },
    {
      type: "urn:proofline:api:v2:not_found",
      status: 404,
      title: "Not Found",
      detail: "Not found.",
    },
  ];
  const fixture = await server(t, (_request, response, calls) => {
    const problem = problems[(calls.length - 1) % problems.length];
    json(response, problem.status, problem, {
      "Content-Type": "application/problem+json",
    });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const body = { yaml: "version: 2" };
  const selectors = [
    [
      "/v2/orgs/{org_id}/repos/{repo_id}/config:validate",
      () =>
        client.validateRepoConfig(
          { path: { org_id: orgId, repo_id: repoId } },
          body,
        ),
    ],
    [
      "/v2/orgs/{org_id}/repos/config:validate",
      () =>
        client.validateNamedRepoConfig(
          {
            path: { org_id: orgId },
            query: {
              full_name: "acme/project",
              provider: "github",
              host: "git.acme.test",
            },
          },
          body,
        ),
    ],
  ];
  for (const [path, validate] of selectors) {
    for (const problem of problems) {
      assert.equal(
        contract.paths[path].post.responses[problem.status]?.content[
          "application/problem+json"
        ]?.schema.$ref,
        "#/components/schemas/Problem",
        `${path} must declare a typed ${problem.status} response`,
      );
      await assert.rejects(validate, (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, problem.status);
        assert.equal(error.type, problem.type);
        assert.equal(error.detail, problem.detail);
        assert.equal(error.code, problem.code);
        return true;
      });
    }
  }
});

test("a problem without a detail keeps its status and title", async (t) => {
  const fixture = await server(t, (_request, response) =>
    json(
      response,
      500,
      { title: "internal error", status: 500, detail: null },
      { "Content-Type": "application/problem+json" },
    ),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => {
      assert(error instanceof ProoflineError);
      assert.equal(error.status, 500);
      assert.equal(error.type, "about:blank");
      assert.equal(error.title, "internal error");
      assert(!error.detail.includes("without a problem detail"));
      assert(error.detail.includes("internal error"));
      return true;
    },
  );
  assert.equal(fixture.calls.length, 1);
});

test("exhausted or refused retries retain status and fixed diagnostics without raw bodies", async (t) => {
  const logs = [];
  for (const method of ["log", "debug", "info", "warn", "error"]) {
    t.mock.method(console, method, (...args) => logs.push(inspect(args)));
  }
  for (const status of [429, 503]) {
    for (const [name, body, contentType] of refusalBodies) {
      for (const header of ["0", "not-a-date", "61"]) {
        await t.test(`${status} ${name} Retry-After ${header}`, async (t) => {
          const fixture = await server(t, (_, response) => {
            response.writeHead(status, {
              "Content-Type": contentType,
              "Retry-After": header,
            });
            response.end(body);
          });
          const client = new ProoflineClient({
            baseUrl: fixture.baseUrl,
            token,
          });
          await assert.rejects(
            client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
            (error) => {
              assert(error instanceof ProoflineError);
              assert.equal(error.status, status);
              assert.equal(error.type, "about:blank");
              assert.equal(
                error.detail,
                "the server refused the request without a problem detail",
              );
              for (const diagnostic of [
                inspect(error),
                String(error),
                JSON.stringify(error),
              ]) {
                assert(!diagnostic.includes(responseCanary));
                assert(!diagnostic.includes(token));
              }
              return true;
            },
          );
          assert.equal(fixture.calls.length, header === "0" ? 4 : 1);
        });
      }
    }
  }
  assert(!logs.join("\n").includes(responseCanary));
  assert(!logs.join("\n").includes(token));
});

test("a well-formed Problem keeps its fields after retry exhaustion", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(
      response,
      503,
      { type: "urn:proofline:unavailable", detail: responseCanary },
      {
        "Content-Type": "application/problem+json",
        "Retry-After": "0",
      },
    ),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) =>
      error instanceof ProoflineError &&
      error.status === 503 &&
      error.type === "urn:proofline:unavailable" &&
      error.detail === responseCanary,
  );
  assert.equal(fixture.calls.length, 4);
});

test("non-JSON mutation and MCP POST refusals make one attempt", async (t) => {
  for (const status of [429, 503]) {
    for (const [name, body, contentType] of refusalBodies) {
      await t.test(`${status} ${name}`, async (t) => {
        const fixture = await server(t, (_, response) => {
          response.writeHead(status, {
            "Content-Type": contentType,
            "Retry-After": "0",
          });
          response.end(body);
        });
        const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
        for (const send of [
          () =>
            client.rerunReview({
              path: { org_id: orgId, review_id: reviewId },
            }),
          () =>
            client.knowledge.getWikiPage({
              repository: "owner/name",
              page_key: "index",
            }),
        ]) {
          const before = fixture.calls.length;
          await assert.rejects(
            send(),
            (error) =>
              error instanceof ProoflineError &&
              error.status === status &&
              error.type === "about:blank",
          );
          assert.equal(fixture.calls.length - before, 1);
          assert.equal(fixture.calls.at(-1).method, "POST");
        }
      });
    }
  }
});

test("refusal retries preserve response bounds and the caller deadline", async (t) => {
  let mode = "oversized";
  const fixture = await server(t, (_, response) => {
    response.writeHead(503, {
      "Content-Type": "text/html",
      // Longer than the wait below, so the client stops without a second request.
      "Retry-After": mode === "deadline" ? "5" : "0",
    });
    if (mode === "oversized")
      return response.end("x".repeat(8 * 1024 * 1024 + 1));
    if (mode === "partial") return response.write("<html>");
    response.end("<html>unavailable</html>");
  });
  const client = new ProoflineClient({
    baseUrl: fixture.baseUrl,
    token,
    requestTimeoutMs: 5_000,
  });
  const boundedClient = new ProoflineClient({
    baseUrl: fixture.baseUrl,
    token,
    requestTimeoutMs: responseTimeoutMs,
  });
  for (const next of ["oversized", "partial"]) {
    mode = next;
    const before = fixture.calls.length;
    const started = performance.now();
    await assert.rejects(
      (next === "partial" ? boundedClient : client).getReview({
        path: { org_id: orgId, review_id: reviewId },
      }),
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.status, 503);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        if (next === "oversized")
          assert.equal(error.detail, "the response exceeds 8 MiB");
        return true;
      },
    );
    // The body never ends, and the default request timeout is 30 s.
    if (next === "partial") assert(performance.now() - started < 15_000);
    assert.equal(fixture.calls.length - before, 1);
  }
  mode = "deadline";
  const before = fixture.calls.length;
  const result = await client.waitForReview(orgId, reviewId, {
    timeoutMs: responseTimeoutMs,
  });
  assert.equal(result.status, "TIMED_OUT");
  assert.equal(fixture.calls.length - before, 1);
});
// Shared browser URL vectors for 16 network-order UUID bytes.
const reviewIds = [
  ["01a28f85-0565-74a7-adff-7af725dd902e", "AaKPhQVldKet_3r3Jd2QLg"],
  ["01a28f8e-dcd0-7540-a00d-ff4188aeecc4", "AaKPjtzQdUCgDf9BiK7sxA"],
  ["00000000-0000-0000-0000-000000000000", "AAAAAAAAAAAAAAAAAAAAAA"],
  ["ffffffff-ffff-ffff-ffff-ffffffffffff", "_____________________w"],
  ["00112233-4455-4677-8899-aabbccddeeff", "ABEiM0RVRneImaq7zN3u_w"],
  ["fbffffff-ffff-4fff-8fff-ffffffffffff", "-_______T_-P_________w"],
  ["00000000-0000-0000-0000-000000000001", "AAAAAAAAAAAAAAAAAAAAAQ"],
  ["00000000-0000-0000-0000-000000000002", "AAAAAAAAAAAAAAAAAAAAAg"],
  ["00000000-0000-0000-0000-000000000003", "AAAAAAAAAAAAAAAAAAAAAw"],
];

test("waitForReview compacts only the browser link and preserves wire UUIDs", async (t) => {
  const fixture = await server(t, (request, response) =>
    json(response, 200, { ...review(), id: request.url.split("/").at(-1) }),
  );
  withEnvironment(t, "PROOFLINE_BASE_URL", fixture.baseUrl);
  const client = new ProoflineClient({ token });
  for (const [index, [org, orgSegment]] of reviewIds.entries()) {
    const [id, reviewSegment] = reviewIds[(index + 1) % reviewIds.length];
    const reviewUuid = id.toUpperCase();
    const result = await client.waitForReview(org, reviewUuid);
    assert.equal(
      result.reviewUrl,
      `${fixture.baseUrl}/orgs/by-id/${orgSegment}/reviews/${reviewSegment}`,
    );
    assert.equal(result.review.id, reviewUuid);
    assert.equal(fixture.calls.length, index + 1);
    const call = fixture.calls[index];
    assert.equal(call.method, "GET");
    assert.equal(
      call.url,
      `/api/v1/organizations/${org}/reviews/${reviewUuid}`,
    );
    assert.equal(call.body, "");
  }
});

test("review links use the hosted or explicitly configured origin without a request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected request");
  });
  const set = withEnvironment(t, "PROOFLINE_BASE_URL", undefined);
  const hosted = new ProoflineClient({ token });
  set("https://ignored.example");
  const custom = new ProoflineClient({
    token,
    baseUrl: "https://console.example:8443/",
  });
  for (const [client, origin] of [
    [hosted, "https://proofline.sh"],
    [custom, "https://console.example:8443"],
  ]) {
    const result = await client.waitForReview(orgId, reviewId, {
      timeoutMs: 0,
    });
    assert.equal(result.reviewUrl, `${origin}${reviewPath}`);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("waitForReview rejects malformed identifiers before any request", async (t) => {
  const fixture = await server(t, (_request, response) =>
    json(response, 500, {}),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const before = fixture.calls.length;
  const bad = [
    undefined,
    7,
    "  ",
    "not-a-uuid",
    `${orgId} `,
    "../x",
    ...reviewIds.map(([, compact]) => compact),
    "",
    "AAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAA==",
    "AAAAAAAAAAAAAAAAAAAAAB",
    "AAAAAAAAAAAAAAAAAAAAAx",
    "AAAAAAAAAAAAAAAAAAAAAR",
    "AAAAAAAAAAAAAAAAAAAAAh",
    "+AAAAAAAAAAAAAAAAAAAAA",
    "/AAAAAAAAAAAAAAAAAAAAA",
    " AAAAAAAAAAAAAAAAAAAAAA",
    "AAAAAAAAAAAAAAAAAAAAAA\n",
    "abcdef",
    "00000000000000000000000000000000",
  ];
  for (const timeoutMs of [0, 80])
    for (const value of bad) {
      await assert.rejects(
        client.waitForReview(value, reviewId, { timeoutMs }),
        /orgId must be a UUID string/,
      );
      await assert.rejects(
        client.waitForReview(orgId, value, { timeoutMs }),
        /reviewId must be a UUID string/,
      );
    }
  assert.equal(fixture.calls.length, before);
});

test("a retryable refusal times the wait out only when cut off at the wait deadline", async (t) => {
  for (const status of [429, 503, 403]) {
    for (const clock of ["elapsed", "native-abort", "interrupted"]) {
      await t.test(`${status} ${clock}`, async (t) => {
        const real = performance.now.bind(performance);
        let skew = 0;
        const fixture = await server(t, (_, response) => {
          response.writeHead(status, {
            "Content-Type": "application/problem+json",
            "Retry-After": "1",
          });
          // The headers and a first chunk arrive; the rest never does.
          response.write('{"type":"about:blank","detail":"', () => {
            if (clock === "native-abort") return;
            // "elapsed": the observed clock passes the wait deadline, then the
            // read fails while the request's abort signal, 20 seconds away, has
            // not fired. "interrupted": the read fails long before the deadline.
            setTimeout(() => {
              if (clock === "elapsed") skew = 600_000;
              response.socket.end();
            }, 20);
          });
        });
        const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
        const reviewUrl = `${fixture.baseUrl}${reviewPath}`;
        // "elapsed" reports the expiry only through the observed clock;
        // "native-abort" freezes that clock before the deadline, so only the
        // request's abort signal reports that the wait deadline expired;
        // "interrupted" ends the body while the deadline is still far away.
        const observed = real();
        const mocked = t.mock.method(performance, "now", () =>
          clock === "native-abort" ? observed : real() + skew,
        );
        try {
          const waiting = client.waitForReview(orgId, reviewId, {
            // Long enough for the headers to arrive before the abort fires.
            timeoutMs: clock === "native-abort" ? 500 : 20_000,
          });
          if (status === 403 || clock === "interrupted") {
            // A refusal that is not retried, or a body cut off before the
            // deadline, keeps its status and error, as before.
            await assert.rejects(
              waiting,
              (error) =>
                error instanceof ProoflineError &&
                error.status === status &&
                error.type === "urn:proofline:sdk:invalid-response",
            );
          } else {
            const result = await waiting;
            assert.equal(result.status, "TIMED_OUT");
            assert.equal(result.review, null);
            assert.equal(result.reviewUrl, reviewUrl);
          }
        } finally {
          mocked.mock.restore();
        }
        assert.equal(fixture.calls.length, 1);
      });
    }
  }
});

test("invalid UTF-8 never hides successful-body or incomplete-body failures", async (t) => {
  for (const status of [200, 429, 503]) {
    for (const mode of [
      "complete",
      "oversized",
      "truncated",
      "interrupted",
      "stalled",
    ]) {
      if (status !== 200 && mode === "complete") continue;
      await t.test(`${status} ${mode}`, async (t) => {
        const fixture = await server(t, (_, response) => {
          response.writeHead(status, {
            "Content-Type": "application/json",
            "Retry-After": "0",
            ...(mode === "truncated"
              ? {
                  "Content-Length": String(invalidUtf8Body.length + 100),
                  Connection: "close",
                }
              : {}),
          });
          if (mode === "oversized")
            return response.end(Buffer.alloc(8 * 1024 * 1024 + 1, 0xff));
          if (mode === "stalled") return response.write(invalidUtf8Body);
          if (mode === "interrupted") {
            // End the TCP stream without terminating the chunked HTTP body.
            response.write(invalidUtf8Body, () => response.socket.end());
            return;
          }
          response.end(invalidUtf8Body);
        });
        const client = new ProoflineClient({
          baseUrl: fixture.baseUrl,
          token,
          requestTimeoutMs: mode === "stalled" ? 500 : 5_000,
        });
        await assert.rejects(
          client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
          (error) => {
            assert(error instanceof ProoflineError);
            const lost =
              status === 200 &&
              ["truncated", "interrupted", "stalled"].includes(mode);
            assert.equal(error.status, lost ? 0 : status);
            assert.equal(
              error.type,
              lost
                ? "urn:proofline:sdk:transport"
                : "urn:proofline:sdk:invalid-response",
            );
            if (mode === "oversized")
              assert.equal(error.detail, "the response exceeds 8 MiB");
            assert(!error.detail.includes(token));
            assert(!error.detail.includes(responseCanary));
            return true;
          },
        );
        assert.equal(fixture.calls.length, 1);
      });
    }
  }
});

test("review waits recover from invalid UTF-8 refusals and retain retry deadlines", async (t) => {
  for (const status of [429, 503]) {
    for (const retryAfter of ["0", "60"]) {
      await t.test(`${status} Retry-After ${retryAfter}`, async (t) => {
        const fixture = await server(t, (_, response, calls) => {
          if (calls.length === 1) {
            response.writeHead(status, { "Retry-After": retryAfter });
            return response.end(invalidUtf8Body);
          }
          json(response, 200, review());
        });
        const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
        const result = await client.waitForReview(orgId, reviewId, {
          timeoutMs: 5_000,
        });
        assert.equal(
          result.status,
          retryAfter === "0" ? "COMPLETED" : "TIMED_OUT",
        );
        assert.equal(fixture.calls.length, retryAfter === "0" ? 2 : 1);
      });
    }
  }
});

test("a review wait honors a Retry-After longer than one read does", async (t) => {
  // A read without a caller deadline waits at most a minute for a retry. A review
  // wait spends its own deadline, so it honors a longer hint that fits inside it
  // instead of ending the wait with the server's refusal.
  const waits = [];
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...rest) => {
    if (delay !== 90_000) return original(callback, delay, ...rest);
    waits.push(delay);
    return original(callback, 0, ...rest);
  });
  const held = await server(t, (_, response, calls) =>
    calls.length === 1
      ? json(
          response,
          503,
          { type: "urn:proofline:unavailable", detail: responseCanary },
          { "Retry-After": "90" },
        )
      : json(response, 200, review()),
  );
  const client = new ProoflineClient({ baseUrl: held.baseUrl, token });
  const waited = await client.waitForReview(orgId, reviewId, {
    timeoutMs: 10 * 60_000,
  });
  assert.equal(waited.status, "COMPLETED");
  assert.equal(held.calls.length, 2);
  assert.deepEqual(waits, [90_000]);

  // The same hint cannot fit inside a shorter wait, which times out instead of
  // throwing the refusal, and one read still refuses a hint it cannot spend.
  const late = await server(t, (_, response) =>
    json(
      response,
      503,
      { type: "urn:proofline:unavailable", detail: responseCanary },
      { "Retry-After": "90" },
    ),
  );
  const short = new ProoflineClient({ baseUrl: late.baseUrl, token });
  const outcome = await short.waitForReview(orgId, reviewId, {
    timeoutMs: 60_000,
  });
  assert.equal(outcome.status, "TIMED_OUT");
  assert.equal(late.calls.length, 1);
  await assert.rejects(
    short.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => error instanceof ProoflineError && error.status === 503,
  );
  assert.equal(late.calls.length, 2);
});

test("export reads retry non-JSON refusals independently of the successful format", async (t) => {
  for (const format of ["csv", "ndjson"]) {
    for (const [name, body, contentType] of refusalBodies) {
      await t.test(`${format} ${name}`, async (t) => {
        const fixture = await server(t, (_, response, calls) => {
          if (calls.length === 1) {
            response.writeHead(503, {
              "Content-Type": contentType,
              "Retry-After": "0",
            });
            return response.end(body);
          }
          response.writeHead(200, {
            "Content-Type":
              format === "csv" ? "text/csv" : "application/x-ndjson",
            "X-Proofline-Export-Version": "1",
            "X-Proofline-Export-Settled-Until": "2026-10-25T00:00:00Z",
          });
          response.end(
            format === "csv"
              ? "dataset_version,claim\r\n1,hello\r\n"
              : '{"dataset_version":1,"claim":"hello"}\n',
          );
        });
        const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
        const page = await client.exportReviews({
          path: { org_id: orgId, dataset: "findings" },
          query: {
            from: "2026-10-01T00:00:00Z",
            to: "2026-10-25T00:00:00Z",
            format,
          },
        });
        assert.equal(page.rows[0].claim, "hello");
        assert.equal(fixture.calls.length, 2);
      });
    }
  }
});

test("export pages reject settled-until values that are not RFC3339 instants", async (t) => {
  for (const value of [
    "2026-11-16T00:00:00",
    "2026-11-16",
    "2026-02-30T00:00:00Z",
    "1",
    `2026-11-16T00:00:00.${"0".repeat(64)}Z`,
  ]) {
    await t.test(value.slice(0, 40), async (t) => {
      const fixture = await server(t, (_, response) => {
        response.writeHead(200, {
          "Content-Type": "text/csv",
          "X-Proofline-Export-Version": "1",
          "X-Proofline-Export-Settled-Until": value,
        });
        response.end("dataset_version,claim\r\n1,hello\r\n");
      });
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        client.exportReviews({
          path: { org_id: orgId, dataset: "findings" },
          query: {
            from: "2026-10-01T00:00:00Z",
            to: "2026-10-25T00:00:00Z",
            format: "csv",
          },
        }),
        (error) => error.status === 200,
      );
    });
  }
});

test("waitForReview rejects an invalid headCommitSha before sending a request", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, review()),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const headCommitSha of [
    null,
    ["a".repeat(40)],
    "",
    "abc1234",
    "a".repeat(41),
    "a".repeat(63),
    "g".repeat(40),
    "０".repeat(64),
    `${"a".repeat(40)}\n`,
  ]) {
    await assert.rejects(
      client.waitForReview(orgId, reviewId, { headCommitSha }),
      TypeError,
    );
  }
  assert.equal(fixture.calls.length, 0);
});

test("waitForReview compares the source head with the full SHA regardless of case", async (t) => {
  let body;
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const length of [40, 64]) {
    const headCommitSha = "aB01".repeat(length / 4);
    body = { ...review(), head_commit_sha: headCommitSha.toUpperCase() };
    const result = await client.waitForReview(orgId, reviewId, {
      headCommitSha,
    });
    assert.equal(result.status, "COMPLETED");
    assert.deepEqual(result.gaps, []);
  }
});

test("waitForReview stops on the first read when the GitLab merge commit differs from the source head", async (t) => {
  const sourceHead = "a".repeat(40);
  const mergeCommit = "b".repeat(40);
  let body;
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const status of [
    "PENDING",
    "RUNNING",
    "COMPLETED",
    "INCOMPLETE",
    "FAILED",
  ]) {
    body = {
      ...review(status),
      head_commit_sha: sourceHead,
      incomplete_causes: ["EVIDENCE_UNAVAILABLE"],
    };
    const before = fixture.calls.length;
    const result = await client.waitForReview(orgId, reviewId, {
      headCommitSha: mergeCommit,
      timeoutMs: responseTimeoutMs,
    });
    assert.equal(fixture.calls.length, before + 1);
    assert.equal(result.status, "INCOMPLETE");
    assert.equal(result.reason, "The review is pinned to another head commit.");
    assert.deepEqual(result.review, body);
    assert.deepEqual(result.gaps, [
      {
        assessmentId: "",
        status: "UNKNOWN",
        incompletenessKind: null,
        reasonCodes: ["HEAD_COMMIT_MISMATCH"],
        releaseEvidenceGap: null,
        checks: [],
      },
    ]);
  }
});

test("waitForReview reports a missing head without hiding failure or stop outcomes", async (t) => {
  let body;
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const status of ["COMPLETED", "FAILED", "STOPPED"]) {
    body = review(status);
    const result = await client.waitForReview(orgId, reviewId, {
      headCommitSha: "a".repeat(40),
    });
    assert.equal(result.status, status === "COMPLETED" ? "INCOMPLETE" : status);
    assert.equal(result.reason, "The review names no head commit.");
    assert.deepEqual(result.gaps.at(-1).reasonCodes, [
      "HEAD_COMMIT_UNAVAILABLE",
    ]);
  }
});

test("waiting reports unique review causes in order before falling back", async (t) => {
  let body;
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const [causes, reasonCodes] of [
    [undefined, ["REVIEW_STATE_UNAVAILABLE"]],
    [[], ["REVIEW_STATE_UNAVAILABLE"]],
    ["POLICY_EXCLUDED", ["REVIEW_STATE_UNAVAILABLE"]],
    [
      [
        "POLICY_EXCLUDED",
        "",
        null,
        "FUTURE_CAUSE",
        "POLICY_EXCLUDED",
        "UNKNOWN",
      ],
      ["POLICY_EXCLUDED", "FUTURE_CAUSE", "UNKNOWN"],
    ],
  ]) {
    body = { ...review("INCOMPLETE"), incomplete_causes: causes };
    const result = await client.waitForReview(orgId, reviewId);
    assert.equal(result.status, "INCOMPLETE");
    assert.deepEqual(result.gaps, [
      {
        assessmentId: "",
        status: "INCOMPLETE",
        incompletenessKind: null,
        reasonCodes,
        releaseEvidenceGap: null,
        checks: [],
      },
    ]);
  }
});

test("waiting adds only review causes missing from assessment and check gaps", async (t) => {
  const body = review("INCOMPLETE", [
    {
      ...assessment("INCOMPLETE"),
      reason_codes: ["EVIDENCE_UNAVAILABLE"],
      checks: {
        receipt_recorded: true,
        status: "UNRESOLVED",
        families: [
          {
            name: "Environment reachability",
            outcome: "UNRESOLVED",
            lifecycle: "GATING",
            unresolved_reason: "NOT_CONFIGURED",
          },
        ],
      },
    },
  ]);
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  body.incomplete_causes = ["EVIDENCE_UNAVAILABLE", "NOT_CONFIGURED"];
  const covered = await client.waitForReview(orgId, reviewId);
  assert.equal(covered.gaps.length, 1);
  assert.equal(covered.gaps[0].assessmentId, assessmentId);
  assert.equal(covered.gaps[0].checks[0].unresolvedReason, "NOT_CONFIGURED");

  body.incomplete_causes.push("MODEL_BUDGET_EXHAUSTED");
  const result = await client.waitForReview(orgId, reviewId);
  assert.deepEqual(result.gaps[0], covered.gaps[0]);
  assert.equal(result.gaps.length, 2);
  assert.equal(result.gaps[1].assessmentId, "");
  assert.deepEqual(result.gaps[1].reasonCodes, ["MODEL_BUDGET_EXHAUSTED"]);
});

test("waiting retains assessment gaps, unknown states and unresolved checks without inferring from findings", async (t) => {
  let body = review("INCOMPLETE", [
    {
      ...assessment("INCOMPLETE"),
      reason_codes: ["WORLD_UNAVAILABLE"],
      incompleteness_kind: "EVIDENCE_UNAVAILABLE",
      release_evidence_gap: "pinned World evidence is unavailable",
    },
  ]);
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const incomplete = await client.waitForReview(orgId, reviewId);
  const reviewUrl = `${fixture.baseUrl}${reviewPath}`;
  assert.equal(incomplete.status, "INCOMPLETE");
  assert.equal(incomplete.reviewUrl, reviewUrl);
  assert.deepEqual(incomplete.gaps[0].reasonCodes, [
    "WORLD_UNAVAILABLE",
    "EVIDENCE_UNAVAILABLE",
    "pinned World evidence is unavailable",
  ]);
  assert.equal(
    incomplete.gaps[0].releaseEvidenceGap,
    "pinned World evidence is unavailable",
  );
  body = review("COMPLETED");
  const completed = await client.waitForReview(orgId, reviewId);
  assert.equal(completed.status, "COMPLETED");
  assert.equal(completed.reviewUrl, reviewUrl);
  for (const status of ["FAILED", "STOPPED", "UNKNOWN_PROVIDER_STATE"]) {
    body = { ...review(status), incomplete_causes: ["POLICY_EXCLUDED"] };
    const result = await client.waitForReview(orgId, reviewId);
    assert.equal(
      result.status,
      status.startsWith("UNKNOWN") ? "INCOMPLETE" : status,
    );
    assert.equal(result.reviewUrl, reviewUrl);
    assert.deepEqual(
      result.gaps.map((gap) => gap.reasonCodes),
      status === "UNKNOWN_PROVIDER_STATE" ? [["REVIEW_STATE_UNAVAILABLE"]] : [],
    );
  }
  body = review("COMPLETED", [assessment("UNKNOWN_ASSESSMENT_STATE")]);
  const unknown = await client.waitForReview(orgId, reviewId);
  assert.equal(unknown.status, "INCOMPLETE");
  assert.deepEqual(unknown.gaps[0].reasonCodes, ["UNKNOWN_ASSESSMENT_STATUS"]);
  for (const outcome of ["UNRESOLVED", "UNAVAILABLE", "FUTURE_OUTCOME"]) {
    body = review("COMPLETED", [
      {
        ...assessment(),
        checks: {
          receipt_recorded: true,
          status: outcome,
          families: [
            {
              name: "Environment reachability",
              outcome,
              lifecycle: "GATING",
              files: [],
              detail: "evidence gap",
              unresolved_reason: "NEEDS_EVIDENCE",
            },
          ],
        },
      },
    ]);
    const result = await client.waitForReview(orgId, reviewId);
    assert.equal(result.status, "INCOMPLETE");
    assert.equal(result.gaps[0].checks[0].outcome, outcome);
  }
  body = review("COMPLETED", [
    { ...assessment(), incompleteness_kind: "EVIDENCE_UNAVAILABLE" },
  ]);
  const kindOnly = await client.waitForReview(orgId, reviewId);
  assert.equal(kindOnly.status, "INCOMPLETE");
  assert.equal(kindOnly.gaps[0].incompletenessKind, "EVIDENCE_UNAVAILABLE");
  body = review("COMPLETED", []);
  assert.equal(
    (await client.waitForReview(orgId, reviewId)).status,
    "INCOMPLETE",
  );
  body = review("COMPLETED", [
    {
      ...assessment(),
      checks: {
        receipt_recorded: true,
        status: "READY",
        families: [
          {
            name: "Unknown evaluator",
            outcome: "READY",
            lifecycle: "FUTURE_LIFECYCLE",
            files: [],
          },
        ],
      },
    },
  ]);
  assert.equal(
    (await client.waitForReview(orgId, reviewId)).status,
    "INCOMPLETE",
  );
  body = review();
  delete body.assessments[0].checks;
  await assert.rejects(
    client.waitForReview(orgId, reviewId),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response",
  );
  body = review("COMPLETED", [assessment(), assessment()]);
  await assert.rejects(
    client.waitForReview(orgId, reviewId),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response",
  );
});

for (const [outcome, lifecycle] of [
  ["UNRESOLVED", "SHADOW"],
  ["READY", "FUTURE_LIFECYCLE"],
]) {
  test(`waiting preserves ${lifecycle} lifecycle in check-gap summaries`, async (t) => {
    const body = review("COMPLETED", [
      {
        ...assessment(),
        checks: {
          receipt_recorded: true,
          status: "READY",
          families: [
            {
              name: "Environment reachability",
              outcome,
              lifecycle,
              detail: "evidence gap",
              unresolved_reason: "NEEDS_EVIDENCE",
            },
          ],
        },
      },
    ]);
    const fixture = await server(t, (_, response) => json(response, 200, body));
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });

    const result = await client.waitForReview(orgId, reviewId);

    assert.equal(result.status, "INCOMPLETE");
    assert.deepEqual(result.review, body);
    assert.equal(result.gaps.length, 1);
    assert.deepEqual(result.gaps[0].checks, [
      {
        name: "Environment reachability",
        outcome,
        lifecycle,
        detail: "evidence gap",
        unresolvedReason: "NEEDS_EVIDENCE",
      },
    ]);
  });
}

test("CODE-only outcomes retain execution gaps while ENV assessments keep precedence", async (t) => {
  let body;
  const logs = [];
  for (const method of ["log", "debug", "info", "warn", "error"]) {
    t.mock.method(console, method, (...args) => logs.push(inspect(args)));
  }
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const [parent, codeStatus, kind, expected] of [
    ["COMPLETED", "COMPLETED", null, "COMPLETED"],
    ["INCOMPLETE", "INCOMPLETE", "MODEL_BUDGET_EXHAUSTED", "INCOMPLETE"],
    ["COMPLETED", "INCOMPLETE", "FUTURE_CODE_REASON", "INCOMPLETE"],
    ["COMPLETED", "COMPLETED", "EVIDENCE_UNAVAILABLE", "INCOMPLETE"],
    ["FAILED", "INCOMPLETE", "HYPOTHESES_UNRESOLVED", "FAILED"],
    ["STOPPED", "RUNNING", null, "STOPPED"],
    ["COMPLETED", "PENDING", null, "INCOMPLETE"],
    ["EXCLUDED", "EXCLUDED", "POLICY_EXCLUDED", "INCOMPLETE"],
  ]) {
    body = {
      ...review(parent, []),
      code_assessment: {
        ...codeAssessment(codeStatus),
        incompleteness_kind: kind,
        findings: [{ id: findingId, claim: responseCanary }],
      },
    };
    const result = await client.waitForReview(orgId, reviewId);
    assert.equal(result.status, expected);
    assert.equal(
      result.review.code_assessment.findings[0].claim,
      responseCanary,
    );
    if (result.gaps.length) {
      assert.equal(result.gaps[0].assessmentId, findingId);
      assert.equal(result.gaps[0].status, codeStatus);
      assert.equal(result.gaps[0].incompletenessKind, kind);
      assert.deepEqual(result.gaps[0].checks, []);
      if (kind) assert.deepEqual(result.gaps[0].reasonCodes, [kind]);
    } else {
      assert.equal(expected, "COMPLETED");
    }
  }
  for (const code of [
    undefined,
    null,
    { status: "COMPLETED" },
    codeAssessment("FUTURE_STATE"),
    { ...codeAssessment("INCOMPLETE"), incompleteness_kind: "POLICY_EXCLUDED" },
  ]) {
    body = { ...review(), code_assessment: code };
    const result = await client.waitForReview(orgId, reviewId);
    assert.equal(result.status, "COMPLETED");
    assert.deepEqual(result.gaps, []);
  }
  body = {
    ...review("COMPLETED", [
      { ...assessment("INCOMPLETE"), reason_codes: ["WORLD_UNAVAILABLE"] },
    ]),
    code_assessment: codeAssessment(),
  };
  const incomplete = await client.waitForReview(orgId, reviewId);
  assert.equal(incomplete.status, "INCOMPLETE");
  assert.deepEqual(incomplete.gaps[0].reasonCodes, ["WORLD_UNAVAILABLE"]);
  for (const assessments of [[], [assessment()]]) {
    body = {
      ...review("COMPLETED", assessments),
      assessment_count: assessments.length + 1,
      code_assessment: codeAssessment(),
    };
    assert.equal(
      (await client.waitForReview(orgId, reviewId)).status,
      "INCOMPLETE",
    );
  }
  body = {
    ...review("RUNNING", []),
    code_assessment: codeAssessment("RUNNING"),
  };
  const timedOut = await client.waitForReview(orgId, reviewId, {
    timeoutMs: responseTimeoutMs,
    headCommitSha: "a".repeat(40),
  });
  assert.equal(timedOut.status, "TIMED_OUT");
  assert.equal(timedOut.review.code_assessment.status, "RUNNING");
  assert.equal(timedOut.gaps[0].assessmentId, findingId);
  assert.equal(timedOut.reason, "The review names no head commit.");
  assert.deepEqual(timedOut.gaps.at(-1).reasonCodes, [
    "HEAD_COMMIT_UNAVAILABLE",
  ]);
  assert.equal(timedOut.reviewUrl, `${fixture.baseUrl}${reviewPath}`);
  assert.ok(!logs.join("\n").includes(token));
  assert.ok(!logs.join("\n").includes(responseCanary));
});

test("absent or unusable CODE-only results never complete", async (t) => {
  let body;
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const nullFinding = { ...codeAssessment(), findings: [null] };
  const undefinedFinding = { ...codeAssessment(), findings: [undefined] };
  const mixedFinding = {
    ...codeAssessment(),
    findings: [{ id: findingId, claim: responseCanary }, null],
  };
  const withheldAfterNull = {
    ...codeAssessment(),
    findings: [null, { risk_domain: "[withheld: environment value]" }],
  };
  const nullishFindings = new Set([
    nullFinding,
    undefinedFinding,
    mixedFinding,
    withheldAfterNull,
  ]);
  for (const code of [
    undefined,
    null,
    [],
    {},
    { status: "COMPLETED" },
    codeAssessment("FUTURE_STATE"),
    { ...codeAssessment(), id: 42 },
    { ...codeAssessment(), findings: null },
    { ...codeAssessment(), incompleteness_kind: 42 },
    nullFinding,
    undefinedFinding,
    mixedFinding,
    { ...codeAssessment(), findings: [42] },
    { ...codeAssessment(), findings: [[]] },
    withheldAfterNull,
  ]) {
    body = { ...review("COMPLETED", []), code_assessment: code };
    const result = await client.waitForReview(orgId, reviewId);
    assert.equal(result.status, "INCOMPLETE");
    assert.ok(result.reason);
    if (nullishFindings.has(code)) {
      assert.ok(
        result.gaps.some((gap) =>
          gap.reasonCodes?.includes("CODE_ASSESSMENT_UNAVAILABLE"),
        ),
      );
    }
  }
  // An object finding without a risk_domain stays usable. Validation rejects
  // non-objects only; it must not require a particular field on a finding.
  body = {
    ...review("COMPLETED", []),
    code_assessment: { ...codeAssessment(), findings: [{}] },
  };
  const objectFinding = await client.waitForReview(orgId, reviewId);
  assert.equal(objectFinding.status, "COMPLETED");
  assert.deepEqual(objectFinding.gaps, []);
});

test("the wait timeout includes an in-flight request and returns the retained review URL", async (t) => {
  let mode = "pending";
  const fixture = await server(t, (_, response) => {
    if (mode === "pending") return json(response, 200, review("RUNNING"));
    if (mode === "disconnected") return response.destroy();
    if (mode === "partial" || mode === "forbidden") {
      response.writeHead(mode === "forbidden" ? 403 : 200, {
        "Content-Type": "application/json",
      });
      response.write('{"id":');
    }
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const reviewUrl = `${fixture.baseUrl}${reviewPath}`;
  const zero = await client.waitForReview(orgId, reviewId, { timeoutMs: 0 });
  assert.equal(zero.status, "TIMED_OUT");
  assert.equal(
    zero.reason,
    "The SDK stopped waiting at the 0 ms timeout. It received no review.",
  );
  assert.equal(zero.review, null);
  assert.equal(zero.reviewUrl, reviewUrl);
  assert.equal(fixture.calls.length, 0);
  const result = await client.waitForReview(orgId, reviewId, {
    timeoutMs: responseTimeoutMs,
  });
  assert.equal(result.status, "TIMED_OUT");
  assert.equal(result.review.status, "RUNNING");
  assert.equal(
    result.reason,
    `The SDK stopped waiting at the ${responseTimeoutMs} ms timeout. The last observed review status was RUNNING.`,
  );
  assert.equal(result.reviewUrl, reviewUrl);
  mode = "no-headers";
  const started = performance.now();
  const transportTimeout = await client.waitForReview(orgId, reviewId, {
    timeoutMs: 80,
  });
  assert.equal(transportTimeout.status, "TIMED_OUT");
  assert.equal(
    transportTimeout.reason,
    "The SDK stopped waiting at the 80 ms timeout. It received no review.",
  );
  assert.equal(transportTimeout.review, null);
  assert.equal(transportTimeout.reviewUrl, reviewUrl);
  // The response never comes, and the default request timeout is 30 s.
  assert(performance.now() - started < 15_000);
  mode = "partial";
  const partialTimeout = await client.waitForReview(orgId, reviewId, {
    timeoutMs: 80,
  });
  assert.equal(partialTimeout.status, "TIMED_OUT");
  assert.equal(partialTimeout.reason, transportTimeout.reason);
  assert.equal(partialTimeout.reviewUrl, reviewUrl);
  mode = "forbidden";
  await assert.rejects(
    client.waitForReview(orgId, reviewId, { timeoutMs: responseTimeoutMs }),
    (error) => error instanceof ProoflineError && error.status === 403,
  );

  // Keep the observed clock before the deadline while native abort timers expire.
  const observed = performance.now();
  const clock = t.mock.method(performance, "now", () => observed);
  try {
    for (const nextMode of ["no-headers", "partial"]) {
      mode = nextMode;
      const timedOut = await client.waitForReview(orgId, reviewId, {
        timeoutMs: 80,
      });
      assert.equal(timedOut.status, "TIMED_OUT");
      assert.equal(timedOut.reason, transportTimeout.reason);
      assert.equal(timedOut.review, null);
      assert.equal(timedOut.reviewUrl, reviewUrl);
    }

    for (const [nextMode, requestTimeoutMs, timeoutMs, detail] of [
      [
        "no-headers",
        20,
        5_000,
        "the request did not receive a response within its timeout",
      ],
      [
        "partial",
        responseTimeoutMs,
        5_000,
        "the successful response body did not finish within its timeout",
      ],
    ]) {
      mode = nextMode;
      const boundedClient = new ProoflineClient({
        baseUrl: fixture.baseUrl,
        token,
        requestTimeoutMs,
      });
      await assert.rejects(
        boundedClient.waitForReview(orgId, reviewId, { timeoutMs }),
        (error) =>
          error instanceof ProoflineError &&
          error.status === 0 &&
          error.type === "urn:proofline:sdk:transport" &&
          error.detail === detail,
      );
    }

    mode = "disconnected";
    await assert.rejects(
      client.waitForReview(orgId, reviewId, { timeoutMs: 5_000 }),
      (error) =>
        error instanceof ProoflineError &&
        error.status === 0 &&
        error.type === "urn:proofline:sdk:transport" &&
        error.detail === "Could not reach the Proofline API." &&
        error.cause instanceof Error,
    );
    mode = "forbidden";
    await assert.rejects(
      client.waitForReview(orgId, reviewId, { timeoutMs: responseTimeoutMs }),
      (error) => error instanceof ProoflineError && error.status === 403,
    );
  } finally {
    clock.mock.restore();
  }
});

test("a refused connection reports the API as unreachable with its cause", async (t) => {
  // The local port of an open connection has no listener, so it refuses
  // connections, and no parallel test's server can take it while it is held.
  const peer = createServer();
  peer.listen(0, "127.0.0.1");
  await once(peer, "listening");
  const held = connect(peer.address().port, "127.0.0.1");
  t.after(() => {
    held.destroy();
    peer.close();
  });
  await once(held, "connect");
  const port = held.localPort;
  const client = new ProoflineClient({
    baseUrl: `http://127.0.0.1:${port}`,
    token,
  });
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => {
      assert(error instanceof ProoflineError);
      assert.equal(error.status, 0);
      assert.equal(error.type, "urn:proofline:sdk:transport");
      assert.equal(error.detail, "Could not reach the Proofline API.");
      assert(error.cause instanceof Error);
      assert.equal(error.cause.cause?.code, "ECONNREFUSED");
      return true;
    },
  );
});

test("iterReviews rejects invalid inputs before any request", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, { items: [], truncated: false }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = { org_id: orgId };
  for (const parameters of [
    {},
    { path: { org_id: "not-a-uuid" } },
    { path: { org_id: 42 } },
    ...["", "   ", "a b", "a\nb", "a\u0000b", "a\u007fb", "a\u00a0b", 42].map(
      (cursor) => ({ path, query: { cursor } }),
    ),
    ...[0, -1, 101, 1.5, Number.NaN, "1"].map((limit) => ({
      path,
      query: { limit },
    })),
  ]) {
    await assert.rejects(
      client.iterReviews(parameters).next(),
      TypeError,
      inspect(parameters),
    );
  }
  for (const parameters of [undefined, null]) {
    await assert.rejects(client.iterReviews(parameters).next(), {
      name: "TypeError",
      message: "path.org_id must be a UUID string",
    });
  }
  for (const field of ["repository", "environment"]) {
    for (const value of ["", "not-a-uuid", ` ${repoId}`, 42]) {
      await assert.rejects(
        client.iterReviews({ path, query: { [field]: value } }).next(),
        {
          name: "TypeError",
          message: `query.${field} must be a UUID string`,
        },
        inspect({ [field]: value }),
      );
    }
  }
  for (const [name, max] of [
    ["maxPages", 1_000],
    ["maxItems", 100_000],
  ]) {
    for (const value of [0, -1, 1.5, Number.NaN, "1", max + 1]) {
      await assert.rejects(
        client.iterReviews({ path }, { [name]: value }).next(),
        {
          name: "TypeError",
          message: `${name} must be an integer from 1 to ${max}`,
        },
        inspect({ [name]: value }),
      );
    }
  }
  assert.equal(fixture.calls.length, 0);
});

test("iterReviews omits nullish query values and accepts UUID filters, opaque cursors and inclusive bounds", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, { items: [], truncated: false }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const cursor = "opaque/+é==";
  const filters = {
    repository: repoId,
    environment: "00000000-0000-7000-8000-00000000000A",
  };
  for (const query of [
    { repository: null, environment: null, cursor: null, limit: null },
    {
      repository: undefined,
      environment: undefined,
      cursor: undefined,
      limit: undefined,
    },
    filters,
    { cursor, limit: 1 },
    { cursor, limit: 100 },
  ]) {
    await client
      .iterReviews(
        { path: { org_id: orgId }, query },
        { maxPages: 1_000, maxItems: 100_000 },
      )
      .next();
  }
  assert.deepEqual(
    fixture.calls.map(({ url }) =>
      Object.fromEntries(new URL(url, fixture.baseUrl).searchParams),
    ),
    [{}, {}, filters, { cursor, limit: "1" }, { cursor, limit: "100" }],
  );
});

test("pagination keeps filters and refuses cycles, incomplete metadata and resource bounds", async (t) => {
  let mode = "normal";
  const fixture = await server(t, (request, response) => {
    if (mode === "malformed") return json(response, 200, null);
    const query = new URL(request.url, "http://127.0.0.1").searchParams;
    const cursor = query.get("cursor");
    const more = mode !== "normal" || cursor !== "next";
    const id = cursor === "next" ? "second" : "first";
    return json(response, 200, {
      items: [{ id: query.get("repository") === repoId ? id : "other-repo" }],
      truncated: more,
      next_cursor: mode === "missing" ? null : more ? "next" : null,
      filters: { repositories: [], environments: [], authors: [] },
    });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const parameters = { path: { org_id: orgId }, query: { repository: repoId } };
  const query = { ...parameters.query, status: "COMPLETED", cursor: "resume" };
  const path = { org_id: orgId };
  const reviews = client.iterReviews({ path, query });
  assert.equal((await reviews.next()).value.id, "first");
  path.org_id = "00000000-0000-7000-8000-000000000006";
  query.repository = "00000000-0000-7000-8000-000000000005";
  query.status = "FAILED";
  const items = await Array.fromAsync(reviews);
  assert.deepEqual(
    items.map((item) => item.id),
    ["second"],
  );
  assert.deepEqual(
    fixture.calls.map(({ url }) => {
      const { pathname, searchParams: query } = new URL(url, fixture.baseUrl);
      assert.equal(pathname, `/api/v1/organizations/${orgId}/reviews`);
      return [
        query.get("repository"),
        query.get("status"),
        query.get("cursor"),
      ];
    }),
    [
      [repoId, "COMPLETED", "resume"],
      [repoId, "COMPLETED", "next"],
    ],
  );
  mode = "cycle";
  await assert.rejects(
    Array.fromAsync(client.iterReviews(parameters)),
    (error) => error.type === "urn:proofline:sdk:invalid-response",
  );
  mode = "missing";
  await assert.rejects(
    Array.fromAsync(client.iterReviews(parameters)),
    (error) => error.type === "urn:proofline:sdk:invalid-response",
  );
  mode = "normal";
  await assert.rejects(
    Array.fromAsync(client.iterReviews(parameters, { maxPages: 1 })),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:pagination-limit" &&
      error.detail ===
        "Review pagination stopped at maxPages=1 with more pages remaining.",
  );
  await assert.rejects(
    Array.fromAsync(client.iterReviews(parameters, { maxItems: 1 })),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:pagination-limit" &&
      error.detail ===
        "Review pagination stopped at maxItems=1 with more reviews remaining.",
  );
  mode = "malformed";
  await assert.rejects(
    Array.fromAsync(client.iterReviews(parameters)),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response",
  );
});

test("iterReviews rejects a cycle before requesting the starting cursor again", async (t) => {
  const cursors = [];
  const fixture = await server(t, (request, response) => {
    const cursor = new URL(request.url, "http://127.0.0.1").searchParams.get(
      "cursor",
    );
    cursors.push(cursor);
    return json(response, 200, {
      items: [{ id: cursor === "resume" ? "first" : "second" }],
      truncated: true,
      next_cursor: cursor === "resume" ? "page-2" : "resume",
    });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const reviews = client.iterReviews({
    path: { org_id: orgId },
    query: { cursor: "resume" },
  });
  assert.equal((await reviews.next()).value.id, "first");
  assert.equal((await reviews.next()).value.id, "second");
  await assert.rejects(
    reviews.next(),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response" &&
      error.detail === "the review collection has no advancing cursor",
  );
  assert.deepEqual(cursors, ["resume", "page-2"]);
});

test("iterPullRequestReviews rejects invalid inputs before any request", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, { items: [], truncated: false }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = {
    org_id: orgId,
    repository: "repo",
    pull_request_number: 12,
  };
  for (const parameters of [
    {},
    { path: { ...path, org_id: "not-a-uuid" } },
    { path: { ...path, org_id: 42 } },
    ...[undefined, "", ".", "..", 42].map((repository) => ({
      path: { ...path, repository },
    })),
    ...[
      0,
      -1,
      1.5,
      Number.NaN,
      Number.MAX_SAFE_INTEGER + 1,
      "12",
      null,
      undefined,
    ].map((pull_request_number) => ({
      path: { ...path, pull_request_number },
    })),
    ...["", "   ", "a b", "a\nb", "a\u0000b", "a\u007fb", "a\u00a0b", 42].map(
      (cursor) => ({ path, query: { cursor } }),
    ),
    ...[0, -1, 101, 1.5, Number.NaN, "1"].map((limit) => ({
      path,
      query: { limit },
    })),
  ]) {
    await assert.rejects(
      client.iterPullRequestReviews(parameters).next(),
      TypeError,
      inspect(parameters),
    );
  }
  for (const parameters of [undefined, null]) {
    await assert.rejects(client.iterPullRequestReviews(parameters).next(), {
      name: "TypeError",
      message: "path.org_id must be a UUID string",
    });
  }
  for (const field of ["repository", "environment"]) {
    for (const value of ["", "not-a-uuid", ` ${repoId}`, 42]) {
      await assert.rejects(
        client
          .iterPullRequestReviews({ path, query: { [field]: value } })
          .next(),
        {
          name: "TypeError",
          message: `query.${field} must be a UUID string`,
        },
        inspect({ [field]: value }),
      );
    }
  }
  for (const [name, max] of [
    ["maxPages", 1_000],
    ["maxItems", 100_000],
  ]) {
    for (const value of [0, -1, 1.5, Number.NaN, "1", max + 1]) {
      await assert.rejects(
        client.iterPullRequestReviews({ path }, { [name]: value }).next(),
        {
          name: "TypeError",
          message: `${name} must be an integer from 1 to ${max}`,
        },
        inspect({ [name]: value }),
      );
    }
  }
  assert.equal(fixture.calls.length, 0);
});

test("iterPullRequestReviews keeps the pull request path and filters on every page and fetches lazily", async (t) => {
  const fixture = await server(t, (request, response) => {
    const cursor = new URL(request.url, "http://127.0.0.1").searchParams.get(
      "cursor",
    );
    const more = cursor !== "next";
    return json(response, 200, {
      items: [{ id: cursor === "next" ? "second" : "first" }],
      truncated: more,
      next_cursor: more ? "next" : null,
    });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const environment = "00000000-0000-7000-8000-00000000000A";
  const path = {
    org_id: orgId,
    repository: "repo",
    pull_request_number: 12,
  };
  const query = {
    repository: repoId,
    environment,
    status: "COMPLETED",
    cursor: "resume",
    limit: 2,
  };
  const reviews = client.iterPullRequestReviews({ path, query });
  assert.equal((await reviews.next()).value.id, "first");
  path.org_id = "00000000-0000-7000-8000-000000000006";
  path.repository = "other";
  path.pull_request_number = 99;
  query.repository = "00000000-0000-7000-8000-000000000005";
  query.environment = null;
  query.status = "FAILED";
  query.cursor = "changed";
  query.limit = 50;
  const items = await Array.fromAsync(reviews);
  assert.deepEqual(
    items.map((item) => item.id),
    ["second"],
  );
  assert.deepEqual(
    fixture.calls.map(({ url }) => {
      const { pathname, searchParams } = new URL(url, fixture.baseUrl);
      return [
        pathname,
        ...["repository", "environment", "status", "cursor", "limit"].map(
          (name) => searchParams.get(name),
        ),
      ];
    }),
    [
      [
        `/api/v1/organizations/${orgId}/reviews/pr/repo/12`,
        repoId,
        environment,
        "COMPLETED",
        "resume",
        "2",
      ],
      [
        `/api/v1/organizations/${orgId}/reviews/pr/repo/12`,
        repoId,
        environment,
        "COMPLETED",
        "next",
        "2",
      ],
    ],
  );
  const lazyPath = { ...path, org_id: orgId };
  const lazy = client.iterPullRequestReviews({ path: lazyPath });
  assert.equal((await lazy.next()).value.id, "first");
  const requested = fixture.calls.length;
  await lazy.return();
  assert.equal(fixture.calls.length, requested);
});

test("iterPullRequestReviews omits nullish query values and accepts UUID filters and opaque cursors", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, { items: [], truncated: false }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = {
    org_id: orgId,
    repository: "repo",
    pull_request_number: 12,
  };
  const cursor = "opaque/+é==";
  const filters = {
    repository: repoId,
    environment: "00000000-0000-7000-8000-00000000000A",
  };
  for (const query of [
    { repository: null, environment: null, cursor: null, limit: null },
    {
      repository: undefined,
      environment: undefined,
      cursor: undefined,
      limit: undefined,
    },
    filters,
    { cursor, limit: 1 },
    { cursor, limit: 100 },
  ]) {
    await client
      .iterPullRequestReviews(
        { path, query },
        { maxPages: 1_000, maxItems: 100_000 },
      )
      .next();
  }
  assert.deepEqual(
    fixture.calls.map(({ url }) =>
      Object.fromEntries(new URL(url, fixture.baseUrl).searchParams),
    ),
    [{}, {}, filters, { cursor, limit: "1" }, { cursor, limit: "100" }],
  );
});

test("pull request review pagination refuses incomplete metadata and resource bounds", async (t) => {
  let mode = "normal";
  const fixture = await server(t, (request, response) => {
    if (mode === "malformed") return json(response, 200, null);
    const cursor = new URL(request.url, "http://127.0.0.1").searchParams.get(
      "cursor",
    );
    const more = cursor !== "next";
    return json(response, 200, {
      items: [{ id: more ? "first" : "second" }],
      truncated: mode === "extra" ? false : more,
      next_cursor:
        mode === "missing"
          ? null
          : mode === "stalled"
            ? cursor
            : mode === "extra"
              ? "next"
              : more
                ? "next"
                : null,
    });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const path = {
    org_id: orgId,
    repository: "repo",
    pull_request_number: 12,
  };
  const parameters = { path };
  await client.iterPullRequestReviews(parameters).next();
  mode = "missing";
  await assert.rejects(
    Array.fromAsync(client.iterPullRequestReviews(parameters)),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response" &&
      error.detail === "the review collection has no advancing cursor",
  );
  mode = "stalled";
  await assert.rejects(
    Array.fromAsync(
      client.iterPullRequestReviews({ path, query: { cursor: "resume" } }),
    ),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response" &&
      error.detail === "the review collection has no advancing cursor",
  );
  mode = "extra";
  await assert.rejects(
    Array.fromAsync(client.iterPullRequestReviews(parameters)),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response" &&
      error.detail === "the review page has an unexpected continuation cursor",
  );
  mode = "malformed";
  await assert.rejects(
    Array.fromAsync(client.iterPullRequestReviews(parameters)),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response",
  );
  mode = "normal";
  await assert.rejects(
    Array.fromAsync(client.iterPullRequestReviews(parameters, { maxPages: 1 })),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:pagination-limit" &&
      error.detail ===
        "Review pagination stopped at maxPages=1 with more pages remaining.",
  );
  await assert.rejects(
    Array.fromAsync(client.iterPullRequestReviews(parameters, { maxItems: 1 })),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:pagination-limit" &&
      error.detail ===
        "Review pagination stopped at maxItems=1 with more reviews remaining.",
  );
});

test("iterPullRequestReviews rejects a cycle before requesting the starting cursor again", async (t) => {
  const cursors = [];
  const fixture = await server(t, (request, response) => {
    const cursor = new URL(request.url, "http://127.0.0.1").searchParams.get(
      "cursor",
    );
    cursors.push(cursor);
    return json(response, 200, {
      items: [{ id: cursor === "resume" ? "first" : "second" }],
      truncated: true,
      next_cursor: cursor === "resume" ? "page-2" : "resume",
    });
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const reviews = client.iterPullRequestReviews({
    path: { org_id: orgId, repository: "repo", pull_request_number: 12 },
    query: { cursor: "resume" },
  });
  assert.equal((await reviews.next()).value.id, "first");
  assert.equal((await reviews.next()).value.id, "second");
  await assert.rejects(
    reviews.next(),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response" &&
      error.detail === "the review collection has no advancing cursor",
  );
  assert.deepEqual(cursors, ["resume", "page-2"]);
});

test("credentials remain on the configured origin and malformed responses carry no raw body", async (t) => {
  for (const baseUrl of [
    "http://customer.example",
    "http://127.0.0.1.customer.example",
    "https://user:password@customer.example",
    "https://customer.example/?token=secret",
    "https://customer.example/path",
    "https://customer.example?",
    "https://customer.example#",
    "https://customer.example/?#",
    "https://@customer.example",
    "https://:@customer.example",
  ]) {
    assert.throws(() => new ProoflineClient({ baseUrl, token }), TypeError);
  }
  const target = await server(t, (_, response) =>
    json(response, 200, { id: reviewId }),
  );
  let mode = "redirect";
  const fixture = await server(t, (_, response) => {
    if (mode === "redirect")
      return json(response, 302, {}, { Location: target.baseUrl });
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(responseCanary);
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => error.status === 302,
  );
  assert.equal(target.calls.length, 0);
  mode = "malformed";
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) =>
      !inspect(error).includes(responseCanary) &&
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response",
  );
  await assert.rejects(
    client.getReview({ path: { org_id: "..", review_id: reviewId } }),
    TypeError,
  );
});

function withEnvironment(t, name, value) {
  const previous = process.env[name];
  const restore = () => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  };
  t.after(restore);
  const set = (next) => {
    if (next === undefined) delete process.env[name];
    else process.env[name] = next;
  };
  set(value);
  return set;
}

test("a missing token names PROOFLINE_TOKEN when it is unset or empty", (t) => {
  const set = withEnvironment(t, "PROOFLINE_TOKEN", undefined);
  for (const value of [undefined, ""]) {
    set(value);
    assert.throws(() => new ProoflineClient(), {
      name: "TypeError",
      message: "Pass a Proofline token or set PROOFLINE_TOKEN.",
    });
  }
});

test("an invalid token option keeps its validation error", (t) => {
  withEnvironment(t, "PROOFLINE_TOKEN", token);
  for (const value of [
    "",
    "has space",
    "control\u0001",
    "bad\u2014token",
    "caf\u00e9",
    "emoji\u{1F600}",
    "del\u007f",
  ]) {
    assert.throws(() => new ProoflineClient({ token: value }), {
      name: "TypeError",
      message:
        "a nonempty Proofline token of printable ASCII without whitespace is required",
    });
  }
  assert.throws(() => new SecretToken(42), { name: "TypeError" });
});

test("a client without a baseUrl reads PROOFLINE_BASE_URL and sends the token there", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, { id: reviewId }),
  );
  withEnvironment(t, "PROOFLINE_BASE_URL", fixture.baseUrl);
  withEnvironment(t, "PROOFLINE_TOKEN", token);
  const client = new ProoflineClient();
  const review = await client.getReview({
    path: { org_id: orgId, review_id: reviewId },
  });
  assert.equal(review.id, reviewId);
  assert.equal(fixture.calls.length, 1);
  assert.equal(
    fixture.calls[0].url,
    `/api/v1/organizations/${orgId}/reviews/${reviewId}`,
  );
  assert.equal(fixture.calls[0].authorization, `Bearer ${token}`);
});

test("an explicit baseUrl wins over PROOFLINE_BASE_URL", async (t) => {
  const chosen = await server(t, (_, response) =>
    json(response, 200, { id: reviewId }),
  );
  const ignored = await server(t, (_, response) =>
    json(response, 200, { id: reviewId }),
  );
  withEnvironment(t, "PROOFLINE_BASE_URL", ignored.baseUrl);
  const client = new ProoflineClient({ baseUrl: chosen.baseUrl, token });
  await client.getReview({ path: { org_id: orgId, review_id: reviewId } });
  assert.equal(chosen.calls.length, 1);
  assert.equal(ignored.calls.length, 0);
});

test("without a baseUrl or a non-empty PROOFLINE_BASE_URL the client uses https://proofline.sh", async (t) => {
  const requested = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    return new Response(JSON.stringify({ id: reviewId }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  const set = withEnvironment(t, "PROOFLINE_BASE_URL", undefined);
  for (const value of [undefined, ""]) {
    set(value);
    const client = new ProoflineClient({ token });
    await client.getReview({ path: { org_id: orgId, review_id: reviewId } });
  }
  assert.deepEqual(requested, [
    `https://proofline.sh/api/v1/organizations/${orgId}/reviews/${reviewId}`,
    `https://proofline.sh/api/v1/organizations/${orgId}/reviews/${reviewId}`,
  ]);
});

test("an unusable PROOFLINE_BASE_URL is refused by name without echoing its value", (t) => {
  const set = withEnvironment(t, "PROOFLINE_BASE_URL", undefined);
  for (const value of [
    "http://customer.example",
    "https://user:password-canary@customer.example",
    "https://customer.example/path",
    "not a url",
  ]) {
    set(value);
    assert.throws(
      () => new ProoflineClient({ token }),
      (error) =>
        error instanceof TypeError &&
        error.message.startsWith("PROOFLINE_BASE_URL must be") &&
        !error.message.includes("password-canary") &&
        !error.message.includes(value),
    );
  }
  assert.throws(
    () => new ProoflineClient({ baseUrl: "http://customer.example", token }),
    (error) => error.message.startsWith("baseUrl must be"),
  );
});

test("origin rejects ASCII control characters and whitespace before parsing or fetching", async (t) => {
  const fixture = await server(t, (_, response) =>
    json(response, 200, { id: reviewId }),
  );
  let fetchCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    fetchCalls += 1;
    return originalFetch(...args);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const canary = "canary-origin-3331";
  const malformed = [
    ` https://${canary}.example`,
    `https://${canary}.example `,
    ` https://${canary}.example\n`,
    `https://${canary} .example`,
    `https://${canary}\t.example`,
    `https://${canary}\r.example`,
    `https://${canary}\n.example`,
    `\u0001https://${canary}.example`,
    `https://${canary}.example\u001f`,
    `https://${canary}\u0001.example`,
    `https://${canary}\u007f.example`,
    `https://${canary}.example\u007f`,
    ` ${fixture.baseUrl}\n`,
    `${fixture.baseUrl.slice(0, 7)}\t${fixture.baseUrl.slice(7)}`,
    "   ",
    "\t\r\n",
  ];
  // OS environment variables are NUL-terminated, so test NUL directly on baseUrl.
  for (const value of [
    `\u0000https://${canary}.example`,
    `https://${canary}\u0000.example`,
  ]) {
    assert.throws(
      () => new ProoflineClient({ baseUrl: value, token }),
      (error) =>
        error instanceof TypeError &&
        error.message.startsWith("baseUrl must be") &&
        !error.message.includes(value) &&
        !error.message.includes(canary),
    );
  }
  const set = withEnvironment(t, "PROOFLINE_BASE_URL", undefined);
  for (const value of malformed) {
    assert.throws(
      () => new ProoflineClient({ baseUrl: value, token }),
      (error) =>
        error instanceof TypeError &&
        error.message.startsWith("baseUrl must be") &&
        !error.message.includes(value) &&
        !error.message.includes(canary),
    );
    set(value);
    assert.throws(
      () => new ProoflineClient({ token }),
      (error) =>
        error instanceof TypeError &&
        error.message.startsWith("PROOFLINE_BASE_URL must be") &&
        !error.message.includes(value) &&
        !error.message.includes(canary),
    );
  }
  assert.equal(fetchCalls, 0);
  assert.equal(fixture.calls.length, 0);
  // Valid HTTPS and loopback HTTP origins remain accepted.
  set(undefined);
  for (const valid of [
    "https://proofline.sh",
    "https://proofline.sh/",
    fixture.baseUrl,
    "http://localhost:8080",
    "http://[::1]:8080",
  ]) {
    assert.doesNotThrow(() => new ProoflineClient({ baseUrl: valid, token }));
  }
});

test("exports preserve CSV cells, opaque cursors and tenant authorization failures", async (t) => {
  const { baseUrl, calls } = await server(t, (request, response) => {
    if (request.url.includes("cursor=refused"))
      return json(response, 404, { detail: "not found" });
    const csv = request.url.includes("format=csv");
    response.writeHead(200, {
      "content-type": csv ? "text/csv" : "application/x-ndjson",
      "x-proofline-export-version": "2",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
      "x-proofline-export-next-cursor": "opaque/+cursor",
    });
    response.end(
      csv
        ? 'dataset_version,claim\r\n2,"comma, quote "" and\nnewline"\r\n'
        : '{"dataset_version":2,"claim":"hello"}\n',
    );
  });
  const client = new ProoflineClient({ baseUrl, token });
  const parameters = {
    path: { org_id: orgId, dataset: "findings" },
    query: {
      from: "2026-10-01T00:00:00Z",
      to: "2026-10-25T00:00:00Z",
      format: "csv",
    },
  };
  const page = await client.exportReviews(parameters);
  assert.equal(page.rows[0].claim, 'comma, quote " and\nnewline');
  assert.equal(page.nextCursor, "opaque/+cursor");
  const next = await client.exportReviews({
    ...parameters,
    query: { ...parameters.query, format: "ndjson", cursor: page.nextCursor },
  });
  assert.equal(next.rows[0].dataset_version, 2);
  assert.equal(next.version, 2);
  assert.match(calls[1].url, /cursor=opaque%2F%2Bcursor/);
  assert.equal(calls[0].authorization, `Bearer ${token}`);
  await assert.rejects(
    client.exportReviews({
      ...parameters,
      query: { ...parameters.query, cursor: "refused" },
    }),
    (error) => error instanceof ProoflineError && error.status === 404,
  );
});

test("exports compare Content-Type media types case-insensitively and reject wrong ones", async (t) => {
  let contentType = "Text/CSV; charset=utf-8";
  const { baseUrl } = await server(t, (request, response) => {
    const csv = request.url.includes("format=csv");
    const headers = {
      "x-proofline-export-version": "2",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
    };
    if (contentType !== null) headers["content-type"] = contentType;
    response.writeHead(200, headers);
    response.end(
      csv
        ? "dataset_version,claim\r\n2,mixed-case\r\n"
        : '{"dataset_version":2,"claim":"upper-case"}\n',
    );
  });
  const client = new ProoflineClient({ baseUrl, token });
  const baseQuery = {
    from: "2026-10-01T00:00:00Z",
    to: "2026-10-25T00:00:00Z",
  };

  contentType = "Text/CSV; charset=utf-8";
  const csvPage = await client.exportReviews({
    path: { org_id: orgId, dataset: "findings" },
    query: { ...baseQuery, format: "csv" },
  });
  assert.equal(csvPage.rows[0].claim, "mixed-case");

  contentType = "APPLICATION/X-NDJSON";
  const ndjsonPage = await client.exportReviews({
    path: { org_id: orgId, dataset: "findings" },
    query: { ...baseQuery, format: "ndjson" },
  });
  assert.equal(ndjsonPage.rows[0].claim, "upper-case");

  for (const [format, header] of [
    ["csv", "application/json"],
    ["ndjson", "TEXT/CSV"],
    ["ndjson", null],
  ]) {
    contentType = header;
    await assert.rejects(
      client.exportReviews({
        path: { org_id: orgId, dataset: "findings" },
        query: { ...baseQuery, format },
      }),
      (error) =>
        error instanceof ProoflineError &&
        error.status === 200 &&
        error.type === "urn:proofline:sdk:invalid-response",
    );
  }
});

test("exports reject invalid parameters before fetch or the first page", async (t) => {
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 400 }),
  );
  const client = new ProoflineClient({ token });
  const window = { from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z" };
  async function assertInvalid(parameters, message) {
    const expected = { name: "TypeError", message };
    await assert.rejects(client.exportReviews(parameters), expected);
    await assert.rejects(client.iterExportPages(parameters).next(), expected);
    assert.equal(fetch.mock.callCount(), 0);
  }
  for (const org_id of [
    "not-a-uuid",
    "org/../../admin",
    undefined,
    null,
    [orgId],
    "",
    "   ",
    `x${orgId.slice(1)}`,
    orgId.replaceAll("-", ""),
  ]) {
    await assertInvalid(
      { path: { org_id, dataset: "reviews" }, query: window },
      /org_id.*UUID/,
    );
  }
  for (const cursor of [
    0,
    ["next"],
    "",
    " ",
    "next page",
    "next\tpage",
    "next\u00a0page",
    "next\x00page",
    "next\x1fpage",
    "next\x7fpage",
    "a".repeat(8_193),
    `${"é".repeat(4_096)}a`,
  ]) {
    await assertInvalid(
      {
        path: { org_id: orgId, dataset: "reviews" },
        query: { ...window, cursor },
      },
      /cursor/,
    );
  }
  const tooLong = `2026-01-12T00:00:00.${"0".repeat(44)}Z`;
  for (const [dataset, overrides, message] of [
    ["unknown", {}, /dataset/],
    ["reviews", { format: "json" }, /format/],
    ["reviews", { from: undefined }, /from/],
    ["reviews", { to: null }, /to/],
    ["reviews", { from: "2026-01-01" }, /from/],
    ["reviews", { to: "tomorrow" }, /to/],
    ["reviews", { from: "2026-01-01T00:00:00" }, /from/],
    ["reviews", { to: "2026-01-02T00:00:00" }, /to/],
    ["reviews", { from: "2026-01-01T00:00:00+0000" }, /from/],
    ["reviews", { to: "2026-01-02T00:00:00+01:60" }, /to/],
    ["reviews", { from: "2026-01-01T24:00:00Z" }, /from/],
    ["reviews", { to: "2026-02-29T00:00:00Z" }, /to/],
    ["reviews", { from: tooLong }, /from/],
    ["reviews", { to: tooLong }, /to/],
    ["reviews", { to: "2026-01-01T01:00:00+01:00" }, /from.*to/],
    ["reviews", { to: "2026-01-01T01:00:00+02:00" }, /from.*to/],
    ["reviews", { to: "2026-02-02T00:00:00Z" }, /31 days/],
    ["reviews", { to: "2026-02-01T00:00:00.000000001Z" }, /31 days/],
    ["reviews", { group_by: "repository" }, /group_by.*finding_outcomes/],
    ["finding_outcomes", { group_by: "other" }, /group_by/],
    ["finding_outcomes", { group_by: "" }, /group_by/],
  ]) {
    const parameters = {
      path: { org_id: orgId, dataset },
      query: { ...window, ...overrides },
    };
    await assertInvalid(parameters, message);
  }
});

test("exports preserve supported datasets, grouping and exact window boundaries", async (t) => {
  const { baseUrl, calls } = await server(t, (_, response) => {
    response.writeHead(200, {
      "content-type": "application/x-ndjson",
      "x-proofline-export-version": "1",
      "x-proofline-export-settled-until": "2026-04-01T00:00:00Z",
    });
    response.end();
  });
  const client = new ProoflineClient({ baseUrl, token });
  const mixedCaseOrgId = "ABCDEF01-2345-6789-abcd-ef0123456789";
  const from = `2024-02-29t00:00:00.${"0".repeat(43)}z`;
  const to = "2024-03-31T05:30:00+05:30";
  for (const dataset of [
    "reviews",
    "finding_outcomes",
    "finding_validations",
    "spend",
    "findings",
  ]) {
    await client.exportReviews({
      path: { org_id: mixedCaseOrgId, dataset },
      query: { from, to, group_by: null, cursor: null },
    });
    const url = new URL(calls.at(-1).url, baseUrl);
    assert.ok(url.pathname.endsWith(`/${mixedCaseOrgId}/exports/${dataset}`));
    assert.deepEqual(Object.fromEntries(url.searchParams), { from, to });
  }
  for (const cursor of [undefined, `${"a".repeat(8_190)}é`]) {
    const pages = client.iterExportPages({
      path: { org_id: orgId, dataset: "reviews" },
      query: { from, to, cursor },
    });
    await pages.next();
    const url = new URL(calls.at(-1).url, baseUrl);
    assert.equal(url.searchParams.get("cursor"), cursor ?? null);
  }
  for (const group_by of [
    "repository",
    "environment",
    "risk_domain",
    "severity",
    "subject_kind",
  ]) {
    const query = {
      from: "2026-01-01T19:00:00.000000001-05:00",
      to: "2026-01-02T00:00:00.000000002Z",
      group_by,
    };
    const pages = client.iterExportPages({
      path: { org_id: orgId, dataset: "finding_outcomes" },
      query,
    });
    assert.equal((await pages.next()).done, false);
    const url = new URL(calls.at(-1).url, baseUrl);
    assert.deepEqual(Object.fromEntries(url.searchParams), query);
  }
});

test("export pages follow cursors with the first call's filters, refusing cycles and stopping at the bound", async (t) => {
  const { baseUrl, calls } = await server(t, (request, response) => {
    const url = new URL(request.url, "http://sdk.test");
    const cursor = url.searchParams.get("cursor");
    const next = url.pathname.endsWith("/finding_outcomes")
      ? cursor
        ? null
        : "page-2"
      : url.pathname.endsWith("/findings")
        ? "again"
        : `after-${cursor ?? "start"}`;
    response.writeHead(200, {
      "content-type": "application/x-ndjson",
      "x-proofline-export-version": "1",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
      ...(next ? { "x-proofline-export-next-cursor": next } : {}),
    });
    response.end(`{"dataset_version":1,"page":"${cursor ?? "first"}"}\n`);
  });
  const client = new ProoflineClient({ baseUrl, token });
  const query = {
    from: "2026-10-01T00:00:00Z",
    to: "2026-10-25T00:00:00Z",
  };
  const pages = [];
  const first = {
    path: { org_id: orgId, dataset: "finding_outcomes" },
    query: { ...query, group_by: "repository" },
  };
  for await (const page of client.iterExportPages(first)) {
    pages.push(page.rows[0].page);
    first.query.from = "2026-10-20T00:00:00Z";
    first.query.group_by = "severity";
  }
  assert.deepEqual(pages, ["first", "page-2"]);
  const sent = new URL(calls[1].url, "http://sdk.test").searchParams;
  assert.deepEqual(
    ["from", "to", "group_by", "cursor"].map((name) => sent.get(name)),
    [query.from, query.to, "repository", "page-2"],
  );

  const repeated = [];
  await assert.rejects(
    (async () => {
      for await (const page of client.iterExportPages({
        path: { org_id: orgId, dataset: "findings" },
        query,
      }))
        repeated.push(page);
    })(),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-pagination",
  );
  assert.equal(repeated.length, 1);

  const bounded = [];
  await assert.rejects(
    (async () => {
      for await (const page of client.iterExportPages(
        { path: { org_id: orgId, dataset: "finding_validations" }, query },
        { maxPages: 2 },
      ))
        bounded.push(page);
    })(),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:pagination-limit" &&
      error.detail ===
        "Export pagination stopped at maxPages=2. To resume, pass the last page's nextCursor as query.cursor.",
  );
  assert.equal(bounded.length, 2);
});

test("export versions follow the dataset", async (t) => {
  const served = {
    findings: [
      ["1", 1],
      ["2", 2],
      ["2", 1],
      ["3", 3],
    ],
    finding_validations: [["2", 2]],
    reviews: [
      ["1", 1],
      ["2", 2],
    ],
  };
  const seen = {};
  const { baseUrl } = await server(t, (request, response) => {
    const dataset = new URL(request.url, "http://x").pathname.split("/").pop();
    seen[dataset] = (seen[dataset] ?? 0) + 1;
    const [header, row] = served[dataset][seen[dataset] - 1];
    response.writeHead(200, {
      "content-type": "application/x-ndjson",
      "x-proofline-export-version": header,
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
    });
    response.end(`${JSON.stringify({ dataset_version: row })}\n`);
  });
  const client = new ProoflineClient({ baseUrl, token });
  const outcomes = [];
  for (const [dataset, replies] of Object.entries(served))
    for (const _ of replies)
      outcomes.push([
        dataset,
        await client
          .exportReviews({
            path: { org_id: orgId, dataset },
            query: { from: "2026-10-01T00:00:00Z", to: "2026-10-25T00:00:00Z" },
          })
          .then(
            (page) => page.version,
            (error) => error.type,
          ),
      ]);
  const refused = "urn:proofline:sdk:invalid-response";
  assert.deepEqual(outcomes, [
    ["findings", 1],
    ["findings", 2],
    ["findings", refused],
    ["findings", refused],
    ["finding_validations", 2],
    ["reviews", 1],
    ["reviews", refused],
  ]);
});

test("review exports retain every recorded kind in both formats", async (t) => {
  const kinds = [
    "PULL_REQUEST",
    "DEPLOYMENT",
    "PATCH",
    "COMMIT",
    "FILES",
    "MERGE_GROUP",
    "REVISION_SCAN",
  ];
  const { baseUrl } = await server(t, (request, response) => {
    assert.match(
      request.url,
      new RegExp(`/organizations/${orgId}/exports/reviews\\?`),
    );
    const csv = request.url.includes("format=csv");
    response.writeHead(200, {
      "content-type": csv ? "text/csv" : "application/x-ndjson",
      "x-proofline-export-version": "1",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
    });
    response.end(
      csv
        ? "dataset_version,kind\r\n" +
            kinds.map((kind) => `1,${kind}\r\n`).join("")
        : kinds
            .map((kind) => `${JSON.stringify({ dataset_version: 1, kind })}\n`)
            .join(""),
    );
  });
  const client = new ProoflineClient({ baseUrl, token });
  for (const format of ["csv", "ndjson"]) {
    const page = await client.exportReviews({
      path: { org_id: orgId, dataset: "reviews" },
      query: {
        from: "2026-10-01T00:00:00Z",
        to: "2026-10-25T00:00:00Z",
        format,
      },
    });
    assert.deepEqual(
      page.rows.map((row) => row.kind),
      kinds,
    );
    assert.equal(page.nextCursor, null);
  }
  const work = await mkdtemp(join(tmpdir(), "sdk-export-types-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const fixture = join(work, "consumer.mts");
  await writeFile(
    fixture,
    `
import type { components } from ${JSON.stringify(entry)};
const kinds: components["schemas"]["ReviewsExportRow"]["kind"][] = ${JSON.stringify(kinds)};
console.log(kinds);
`,
  );
  execFileSync(process.execPath, [
    fileURLToPath(
      new URL("../node_modules/typescript/lib/tsc.js", import.meta.url),
    ),
    "--ignoreConfig",
    "--noEmit",
    "--strict",
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--skipLibCheck",
    fixture,
  ]);
});

test("knowledge negotiates MCP and preserves scoped refusals without retry", async (t) => {
  let refusal = false;
  let wrongId = false;
  const { baseUrl, calls } = await server(t, (request, response, seen) => {
    const body = JSON.parse(seen.at(-1).body);
    assert.equal(request.url, "/mcp");
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    if (body.method === "initialize") {
      json(response, 200, {
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-11-25" },
      });
    } else if (body.method === "notifications/initialized") {
      assert.equal(request.headers["mcp-protocol-version"], "2025-11-25");
      response.writeHead(202);
      response.end();
    } else {
      assert.equal(body.params.name, "get_wiki_page");
      assert.deepEqual(body.params.arguments, {
        repository: "owner/name",
        page_key: "index",
        commit: "a".repeat(40),
      });
      if (refusal) json(response, 503, { detail: "unavailable" });
      else
        json(response, 200, {
          jsonrpc: "2.0",
          id: wrongId ? 99 : 2,
          result: {
            isError: true,
            content: [{ type: "text", text: "RESOURCE_NOT_FOUND" }],
          },
        });
    }
  });
  const client = new ProoflineClient({ baseUrl, token });
  const args = {
    repository: "owner/name",
    page_key: "index",
    commit: "a".repeat(40),
  };
  assert.equal((await client.knowledge.getWikiPage(args)).isError, true);
  wrongId = true;
  await assert.rejects(client.knowledge.getWikiPage(args), ProoflineError);
  refusal = true;
  await assert.rejects(client.knowledge.getWikiPage(args), ProoflineError);
  assert.equal(calls.length, 9);
});

function distinctFindingIds(count) {
  return Array.from({ length: count }, (_, i) =>
    i.toString(16).padStart(32, "0"),
  );
}

test("fix helpers reject invalid arguments before MCP initialization", async (t) => {
  const { baseUrl, calls } = await server(t, (_, response) => response.end());
  const { fixes } = new ProoflineClient({ baseUrl, token });
  const invalid = (promise, field) =>
    assert.rejects(
      promise,
      (error) => error instanceof TypeError && error.message.includes(field),
    );
  for (const repository of [
    null,
    "",
    "project",
    "/project",
    "group/",
    "group//project",
    "group/./project",
    "../project",
    "group/a b",
    "group/é",
    "group/project\n",
    `a/${"b".repeat(1023)}`,
  ]) {
    await invalid(fixes.listOpenFindings(repository, 1), "repository");
  }
  for (const number of [
    true,
    "1",
    0,
    -1,
    1.5,
    NaN,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    await invalid(fixes.listOpenFindings("a/b", number), "pullRequestNumber");
  }
  const badIds = [null, [findingId], "bad", `0-${"0".repeat(31)}`];
  for (const id of badIds) {
    await invalid(fixes.getFixContext(id), "findingId");
    await invalid(fixes.getReverification(id), "requestId");
  }
  const args = {
    review_id: reviewId,
    finding_ids: [findingId],
    commit_sha: "a".repeat(40),
  };
  const id = "abcdefab-1234-5678-90ab-abcdefabcdef";
  const invalidValues = {
    review_id: badIds,
    finding_ids: [
      null,
      findingId,
      [],
      distinctFindingIds(21),
      [findingId, "bad"],
      [findingId, findingId],
      [id, id.toUpperCase()],
      [id, id.replaceAll("-", "")],
    ],
    commit_sha: [
      [args.commit_sha],
      "a".repeat(39),
      "a".repeat(41),
      "g".repeat(40),
    ],
    note: [null, 1, "", "\uD800", "😀".repeat(2001)],
  };
  for (const [field, values] of Object.entries(invalidValues)) {
    for (const value of values) {
      await invalid(
        fixes.requestReverification({ ...args, [field]: value }),
        field,
      );
    }
  }
  assert.equal(calls.length, 0);
});

test("fix helpers preserve unavailable context and never retry a verification request", async (t) => {
  const observed = [];
  let refuse = false;
  const result = {
    content: [{ type: "text", text: "untrusted source" }],
    structuredContent: { status: "UNAVAILABLE", items: null },
  };
  const { baseUrl } = await server(t, (request, response, seen) => {
    const body = JSON.parse(seen.at(-1).body);
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    if (body.method === "initialize")
      return json(response, 200, {
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-11-25" },
      });
    if (body.method === "notifications/initialized") {
      response.writeHead(202);
      return response.end();
    }
    observed.push(body.params);
    if (refuse)
      return json(
        response,
        503,
        { detail: "unavailable" },
        { "Retry-After": "0" },
      );
    return json(response, 200, { jsonrpc: "2.0", id: 2, result });
  });
  const client = new ProoflineClient({ baseUrl, token });
  const paths = [
    "owner/name",
    "group/subgroup/project",
    `A_./${"b".repeat(1020)}`,
  ];
  for (const path of paths) {
    assert.deepEqual(await client.fixes.listOpenFindings(path, 1), result);
  }
  const contextId = `{${findingId}}`;
  assert.deepEqual(await client.fixes.getFixContext(contextId), result);
  const args = {
    review_id: `urn:uuid:${reviewId}`,
    finding_ids: distinctFindingIds(20),
    commit_sha: "Ab".repeat(20),
    note: "a😀".repeat(1000),
  };
  const request = structuredClone(args);
  const pending = client.fixes.requestReverification(request);
  request.finding_ids.length = 0;
  assert.deepEqual(await pending, result);
  assert.deepEqual(await client.fixes.getReverification(reviewId), result);
  assert.deepEqual(observed, [
    ...paths.map((repository) => ({
      name: "list_open_findings",
      arguments: { repository, pull_request_number: 1 },
    })),
    { name: "get_fix_context", arguments: { finding_id: contextId } },
    { name: "request_reverification", arguments: args },
    { name: "get_reverification", arguments: { request_id: reviewId } },
  ]);
  const beforeRefusal = observed.length;
  refuse = true;
  await assert.rejects(
    client.fixes.requestReverification(args),
    ProoflineError,
  );
  assert.equal(observed.length, beforeRefusal + 1);
});

test("generated v2 methods carry revisions from reads into conditional writes", async (t) => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const work = await mkdtemp(join(tmpdir(), "sdk-operation-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  for (const name of [
    "src",
    "generate.mjs",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "tsconfig.json",
  ]) {
    await cp(join(root, name), join(work, name), { recursive: true });
  }
  const command = { cwd: work, stdio: "inherit" };
  // pnpm can relink dependencies before running a script, so give the fixture its own install.
  execFileSync("pnpm", ["install", "--offline", "--frozen-lockfile"], command);
  const spec = JSON.parse(
    await readFile(join(root, "openapi.public.json"), "utf8"),
  );
  spec.components.schemas.ExampleResult = {
    type: "object",
    required: ["answer"],
    properties: { answer: { type: "string" } },
  };
  spec.components.parameters ??= {};
  spec.components.parameters.ExampleIdempotencyKey = {
    name: "Idempotency-Key",
    in: "header",
    required: true,
    schema: { type: "string", format: "uuid" },
  };
  const response = {
    description: "Example",
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/ExampleResult" },
      },
    },
  };
  const write = (operationId, precondition) => ({
    operationId,
    parameters: [
      {
        name: precondition,
        in: "header",
        required: true,
        schema: { type: "string" },
      },
      { $ref: "#/components/parameters/ExampleIdempotencyKey" },
    ],
    requestBody: { required: true, content: response.content },
    responses: { 200: response },
  });
  spec.paths["/api/v2/example/{item}"] = {
    parameters: [
      { name: "item", in: "path", required: true, schema: { type: "integer" } },
    ],
    get: {
      operationId: "read_example",
      description: "Read a value containing */ without ending the comment.",
      responses: {
        200: {
          ...response,
          headers: { eTaG: { schema: { type: "string" } } },
        },
      },
    },
    put: write("replace_example", "If-Match"),
    post: write("create_example", "If-None-Match"),
  };
  await writeFile(join(work, "openapi.public.json"), JSON.stringify(spec));
  execFileSync("pnpm", ["run", "generate"], command);
  await writeFile(
    join(work, "src", "example-check.ts"),
    `import type { ProoflineClient } from "./index.js";
const path = { item: 7 };
export async function read(client: ProoflineClient) {
  return client.readExample({ path });
}
export async function replace(client: ProoflineClient, key: string, item = 7) {
  const { body, etag } = await read(client);
  if (etag === null) throw new Error("Missing revision");
  const header = { "If-Match": etag, "Idempotency-Key": key, Authorization: "ignored" };
  return client.replaceExample({ path: { item }, header }, body);
}
export async function create(client: ProoflineClient, key: string, item = 8) {
  return client.createExample({
    path: { item }, header: { "If-None-Match": "*", "Idempotency-Key": key },
  }, { answer: "eight" });
}`,
  );
  execFileSync("pnpm", ["run", "build"], command);
  const built = await import(
    pathToFileURL(join(work, "dist", "index.js")).href
  );
  const example = await import(
    pathToFileURL(join(work, "dist", "example-check.js")).href
  );
  const target = await server(t, (_, res) => json(res, 200, {}));
  const headers = [];
  const { baseUrl, calls } = await server(t, (req, res) => {
    headers.push(req.headers);
    if (req.method === "GET") {
      return json(
        res,
        200,
        { answer: "seven" },
        req.url.endsWith("/9") ? {} : { ETag: '"rev-7"' },
      );
    }
    if (req.url.endsWith("/9")) {
      return json(
        res,
        503,
        { detail: `Unavailable for ${token}` },
        {
          "Retry-After": "0",
        },
      );
    }
    if (req.url.endsWith("/10")) {
      return json(res, 307, {}, { Location: `${target.baseUrl}/elsewhere` });
    }
    return json(res, 200, { answer: req.method === "PUT" ? "seven" : "eight" });
  });
  const client = new built.ProoflineClient({
    baseUrl,
    token: new built.SecretToken(token),
  });
  const key = "a0000000-0000-4000-8000-000000000001";
  assert.deepEqual(await example.read(client), {
    body: { answer: "seven" },
    etag: '"rev-7"',
  });
  assert.equal((await client.readExample({ path: { item: 9 } })).etag, null);
  assert.deepEqual(await example.replace(client, key), { answer: "seven" });
  assert.deepEqual(await example.create(client, key), { answer: "eight" });
  await assert.rejects(example.replace(client, key, 9), (error) => {
    assert.ok(error instanceof built.ProoflineError);
    assert.equal(error.status, 503);
    assert.equal(error.detail, "Unavailable for [redacted]");
    return true;
  });
  await assert.rejects(example.create(client, key, 10), { status: 307 });
  assert.equal(target.calls.length, 0);
  assert.ok(
    calls.every(({ authorization }) => authorization === `Bearer ${token}`),
  );
  const writes = calls.flatMap((call, index) =>
    call.method === "GET"
      ? []
      : [
          [
            call.method,
            call.url,
            JSON.parse(call.body),
            headers[index]["if-match"],
            headers[index]["if-none-match"],
            headers[index]["idempotency-key"],
          ],
        ],
  );
  assert.deepEqual(writes, [
    [
      "PUT",
      "/api/v2/example/7",
      { answer: "seven" },
      '"rev-7"',
      undefined,
      key,
    ],
    ["POST", "/api/v2/example/8", { answer: "eight" }, undefined, "*", key],
    [
      "PUT",
      "/api/v2/example/9",
      { answer: "seven" },
      '"rev-7"',
      undefined,
      key,
    ],
    ["POST", "/api/v2/example/10", { answer: "eight" }, undefined, "*", key],
  ]);
});

test("shared finding vocabulary survives review decode", async (t) => {
  const { severities, code_domains } = JSON.parse(
    await readFile(
      new URL("./fixtures/finding-vocabulary.json", import.meta.url),
      "utf8",
    ),
  );
  const pairs = severities.flatMap((severity) =>
    code_domains.map((riskDomain) => [severity, riskDomain]),
  );
  const findings = pairs.map(([severity, risk_domain]) => ({
    id: findingId,
    severity,
    risk_domain,
    claim: "A synthetic finding.",
    impact: "A synthetic consequence.",
    lifecycle_state: "OPEN",
    evidence_refs: [],
    symbols: [],
    rule_refs: [],
    comment_reactions: [],
  }));
  const body = {
    ...review(),
    code_assessment: { ...codeAssessment(), findings },
  };
  const fixture = await server(t, (_, response) => json(response, 200, body));
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const result = await client.getReview({
    path: { org_id: orgId, review_id: reviewId },
  });
  assert.deepEqual(
    result.code_assessment.findings.map(({ severity, risk_domain }) => [
      severity,
      risk_domain,
    ]),
    pairs,
  );
});

test("shared review outcome contract", async (t) => {
  const contract = JSON.parse(
    await readFile(
      new URL("./fixtures/review-outcomes.json", import.meta.url),
      "utf8",
    ),
  );
  const settled = contract.cases.find(
    (item) => item.name === "review-completed",
  ).review;
  let body;
  let pending;
  let requests;
  const fixture = await server(t, (_, response) => {
    requests += 1;
    json(response, 200, pending && requests > 1 ? settled : body);
  });
  // A pending case polls again after the client's first 5,000 ms interval.
  // The wait is recorded and taken at once; every other timer runs as set.
  const original = globalThis.setTimeout;
  let waits;
  t.mock.method(globalThis, "setTimeout", (callback, delay, ...rest) => {
    if (delay !== 5_000) return original(callback, delay, ...rest);
    waits.push(delay);
    return original(callback, 0, ...rest);
  });
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  for (const item of contract.cases) {
    body = item.review;
    pending = item.outcome === null;
    requests = 0;
    waits = [];
    const result = await client.waitForReview(orgId, body.id);
    assert.equal(
      result.status,
      pending ? "COMPLETED" : item.outcome,
      item.name,
    );
    assert.equal(requests, pending ? 2 : 1, item.name);
    assert.deepEqual(waits, pending ? [5_000] : [], item.name);
    assert.deepEqual(
      result.gaps.map((gap) => ({
        assessment_id: gap.assessmentId || null,
        reason_codes: gap.reasonCodes,
      })),
      item.gaps,
      item.name,
    );
    const answered = pending ? settled : item.review;
    assert.deepEqual(
      result.environmentFindings,
      answered.investigation_findings ?? [],
      item.name,
    );
    const withheld = result.gaps.some((gap) =>
      gap.reasonCodes.includes("ENVIRONMENT_FINDING_WITHHELD"),
    );
    assert.equal(
      /keeps them for 30 days/.test(result.reason),
      withheld,
      item.name,
    );
  }
});

test("waiting matches the review identity without regard to case", async (t) => {
  const lower = "0190abcd-ef01-7000-8000-00000000abcd";
  let id = lower;
  const fixture = await server(t, (_, response) =>
    json(response, 200, { ...review(), id }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const result = await client.waitForReview(orgId, lower.toUpperCase());
  assert.equal(result.status, "COMPLETED");
  assert.equal(result.review.id, lower);
  assert.match(fixture.calls[0].url, /0190ABCD-EF01-7000-8000-00000000ABCD$/);
  id = "0190abcd-ef01-7000-8000-00000000abce";
  await assert.rejects(
    client.waitForReview(orgId, lower),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:invalid-response",
  );
});

test("MCP helpers isolate per-call organizations and preserve refusals", async (t) => {
  const first = orgId;
  const second = "00000000-0000-7000-8000-000000000006";
  const foreign = "00000000-0000-7000-8000-000000000007";
  const admitted = new Set([first, second]);
  const observed = [];
  let concurrent = false;
  const pending = [];
  const { baseUrl, calls } = await server(t, (request, response, seen) => {
    assert.equal(request.url, "/mcp");
    assert.equal(request.headers.authorization, `Bearer ${token}`);
    const body = JSON.parse(seen.at(-1).body);
    if (body.method === "initialize")
      return json(response, 200, {
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-11-25" },
      });
    assert.equal(request.headers["mcp-protocol-version"], "2025-11-25");
    if (body.method === "notifications/initialized") {
      response.writeHead(202);
      return response.end();
    }
    const { name, arguments: args } = body.params;
    observed.push(body.params);
    if (name === "list_organizations") {
      assert.deepEqual(args, {});
      return json(response, 200, {
        jsonrpc: "2.0",
        id: 2,
        result: {
          content: [],
          structuredContent: {
            ok: true,
            data: {
              organizations: [...admitted].map((organization_id) => ({
                organization_id,
              })),
            },
          },
        },
      });
    }
    const code =
      args.organization_id === undefined
        ? "ORGANIZATION_REQUIRED"
        : !admitted.has(args.organization_id)
          ? "NOT_AUTHORIZED"
          : undefined;
    const payload = code
      ? {
          ok: false,
          error: { code, message: "Target refused", retryable: false },
        }
      : { ok: true, data: { organization_id: args.organization_id } };
    const reply = () =>
      json(response, 200, {
        jsonrpc: "2.0",
        id: 2,
        result: {
          isError: code !== undefined,
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      });
    if (concurrent) {
      // Hold both responses until both tool calls have arrived.
      pending.push(reply);
      if (pending.length === 2) for (const send of pending.splice(0)) send();
    } else reply();
  });
  const client = new ProoflineClient({
    baseUrl,
    token,
    requestTimeoutMs: 5_000,
  });
  assert.deepEqual(
    (await client.mcp.listOrganizations()).structuredContent.data.organizations,
    [{ organization_id: first }, { organization_id: second }],
  );
  const cases = [
    [
      "list_wiki_pages",
      (target) =>
        client.knowledge.listWikiPages({
          repository: "owner/name",
          commit: "a".repeat(40),
          ...target,
        }),
      { repository: "owner/name", commit: "a".repeat(40) },
    ],
    [
      "get_wiki_page",
      (target) =>
        client.knowledge.getWikiPage({
          repository: "owner/name",
          page_key: "index",
          ...target,
        }),
      { repository: "owner/name", page_key: "index" },
    ],
    [
      "ask_codebase",
      (target) =>
        client.knowledge.askCodebase({
          repository: "owner/name",
          question: "How?",
          ...target,
        }),
      { repository: "owner/name", question: "How?" },
    ],
    [
      "get_architecture_document",
      (target) => client.knowledge.getArchitectureDocument(reviewId, target),
      { environment_id: reviewId },
    ],
    [
      "get_plan",
      (target) => client.knowledge.getPlan(reviewId, target),
      { plan_id: reviewId },
    ],
    [
      "start_plan_implementation",
      (target) => client.knowledge.startPlanImplementation(reviewId, target),
      { plan_id: reviewId },
    ],
    [
      "get_plan_implementation",
      (target) => client.knowledge.getPlanImplementation(reviewId, target),
      { implementation_id: reviewId },
    ],
    [
      "list_open_findings",
      (target) => client.fixes.listOpenFindings("owner/name", 7, target),
      { repository: "owner/name", pull_request_number: 7 },
    ],
    [
      "get_fix_context",
      (target) => client.fixes.getFixContext(findingId, target),
      { finding_id: findingId },
    ],
    [
      "request_reverification",
      (target) =>
        client.fixes.requestReverification({
          review_id: reviewId,
          finding_ids: [findingId],
          commit_sha: "a".repeat(40),
          note: "fixed",
          ...target,
        }),
      {
        review_id: reviewId,
        finding_ids: [findingId],
        commit_sha: "a".repeat(40),
        note: "fixed",
      },
    ],
    [
      "get_reverification",
      (target) => client.fixes.getReverification(reviewId, target),
      { request_id: reviewId },
    ],
  ];
  for (const [name, invoke, args] of cases) {
    for (const organization_id of [first, second]) {
      const answer = await invoke({ organization_id });
      assert.equal(
        answer.structuredContent.data.organization_id,
        organization_id,
      );
      assert.deepEqual(observed.at(-1), {
        name,
        arguments: { ...args, organization_id },
      });
    }
  }
  concurrent = true;
  const answers = await Promise.all([
    client.knowledge.getPlan(reviewId, { organization_id: first }),
    client.fixes.getFixContext(findingId, { organization_id: second }),
  ]);
  concurrent = false;
  assert.deepEqual(
    answers.map((answer) => answer.structuredContent.data.organization_id),
    [first, second],
  );
  // Reusing an object for another target must not retarget a call that is
  // still negotiating MCP. This also covers the object-taking mutation helper.
  const args = {
    review_id: reviewId,
    finding_ids: [findingId],
    commit_sha: "a".repeat(40),
    organization_id: first,
  };
  concurrent = true;
  const left = client.fixes.requestReverification(args);
  args.organization_id = second;
  const right = client.fixes.requestReverification(args);
  const reused = await Promise.all([left, right]);
  concurrent = false;
  assert.deepEqual(
    reused.map((answer) => answer.structuredContent.data.organization_id),
    [first, second],
  );
  async function refused(organization_id, code) {
    const before = observed.length;
    const target = organization_id === undefined ? {} : { organization_id };
    const answer = await client.fixes.requestReverification({
      review_id: reviewId,
      finding_ids: [findingId],
      commit_sha: "a".repeat(40),
      ...target,
    });
    assert.equal(answer.isError, true);
    assert.equal(answer.structuredContent.error.code, code);
    assert.deepEqual(
      JSON.parse(answer.content[0].text),
      answer.structuredContent,
    );
    assert.equal(observed.length, before + 1);
    assert.equal(observed.at(-1).arguments.organization_id, organization_id);
    assert.equal(
      Object.hasOwn(observed.at(-1).arguments, "organization_id"),
      organization_id !== undefined,
    );
  }
  await refused(undefined, "ORGANIZATION_REQUIRED");
  await refused(foreign, "NOT_AUTHORIZED");
  admitted.delete(first);
  await refused(first, "NOT_AUTHORIZED");
  assert.deepEqual(
    (await client.mcp.listOrganizations()).structuredContent.data.organizations,
    [{ organization_id: second }],
  );
  assert.equal(
    (await client.fixes.getFixContext(findingId, { organization_id: second }))
      .structuredContent.data.organization_id,
    second,
  );
  assert.equal(calls.length, observed.length * 3);
});

test("public MCP types accept existing and targeted calls", async (t) => {
  // Check consumer code against the built public declarations, including
  // object literals whose extra properties JavaScript HTTP tests cannot check.
  const work = await mkdtemp(join(tmpdir(), "sdk-mcp-types-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const fixture = join(work, "consumer.mts");
  await writeFile(
    fixture,
    `
import type { ProoflineClient, KnowledgeResult, McpTarget, RepositoryKnowledge, ReverificationRequest, WalkthroughRead } from ${JSON.stringify(entry)};
import { renderWalkthroughMarkdown } from ${JSON.stringify(entry)};
export async function use(client: ProoflineClient): Promise<void> {
  const approved = await client.listOrganizations();
  await client.listOrganizations({ path: {} });
  // @ts-expect-error The organization comes from the connection.
  await client.listOrganizations({ path: { org_id: "another" } });
  // @ts-expect-error Discovery accepts no member selector.
  await client.listOrganizations({ query: { user_id: "another" } });
  void approved.organizations;
  const target: McpTarget = { organization_id: "00000000-0000-7000-8000-000000000001" };
  const repository: RepositoryKnowledge = { repository: "owner/name", commit: "a".repeat(40), ...target };
  const verification: ReverificationRequest = { review_id: "review-id", finding_ids: ["finding-id"], commit_sha: "a".repeat(40), ...target };
  const results: KnowledgeResult[] = await Promise.all([
    client.mcp.listOrganizations(),
    client.knowledge.listWikiPages({ repository: "owner/name" }),
    client.knowledge.listWikiPages(repository),
    client.knowledge.getWikiPage({ repository: "owner/name", page_key: "index" }),
    client.knowledge.getWikiPage({ repository: "owner/name", page_key: "index", organization_id: "org-id" }),
    client.knowledge.askCodebase({ repository: "owner/name", question: "How?" }),
    client.knowledge.askCodebase({ repository: "owner/name", question: "How?", organization_id: "org-id" }),
    client.knowledge.getArchitectureDocument("environment-id"),
    client.knowledge.getArchitectureDocument("environment-id", target),
    client.knowledge.getPlan("plan-id"),
    client.knowledge.getPlan("plan-id", target),
    client.knowledge.startPlanImplementation("plan-id"),
    client.knowledge.startPlanImplementation("plan-id", target),
    client.knowledge.getPlanImplementation("implementation-id"),
    client.knowledge.getPlanImplementation("implementation-id", target),
    client.fixes.listOpenFindings("owner/name", 7),
    client.fixes.listOpenFindings("owner/name", 7, target),
    client.fixes.getFixContext("finding-id"),
    client.fixes.getFixContext("finding-id", target),
    client.fixes.requestReverification({ review_id: "review-id", finding_ids: ["finding-id"], commit_sha: "a".repeat(40) }),
    client.fixes.requestReverification(verification),
    client.fixes.getReverification("request-id"),
    client.fixes.getReverification("request-id", target),
  ]);
  const walkthroughs: WalkthroughRead[] = await Promise.all([
    client.knowledge.getWalkthrough("review-id"),
    client.knowledge.getWalkthrough("review-id", target),
  ]);
  const parts: number[] = walkthroughs[0]?.walkthrough?.parts.map((part) => part.number) ?? [];
  const rendered: string = renderWalkthroughMarkdown(walkthroughs[0] as WalkthroughRead);
  const stored = await client.getWalkthrough({ path: { org_id: "org-id", review_id: "review-id" } });
  const renderedRest: string = renderWalkthroughMarkdown(stored);
  console.log(results, parts, rendered, renderedRest);
}
`,
  );
  execFileSync(process.execPath, [
    fileURLToPath(
      new URL("../node_modules/typescript/lib/tsc.js", import.meta.url),
    ),
    "--ignoreConfig",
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

test("query objects explode into one pair per member", async (t) => {
  const fixture = await server(t, (_request, response) =>
    json(response, 200, { operation: "set_environment_rule" }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  await client.describeConfigurationOperation({
    path: { org_id: orgId, operation: "set_environment_rule" },
    query: { parameters: { repo_id: repoId, env_id: "staging east" } },
  });
  assert.equal(
    fixture.calls[0].url,
    `/v2/orgs/${orgId}/config/operations/set_environment_rule?repo_id=${repoId}&env_id=staging+east`,
  );
});

test("getWalkthrough returns a stored walkthrough in reading order and refuses denied reads", async (t) => {
  const found = "00000000-0000-7000-8000-000000000011";
  const missing = "00000000-0000-7000-8000-000000000012";
  const gitlab = "00000000-0000-7000-8000-000000000014";
  const unknown = "00000000-0000-7000-8000-000000000015";
  const text = (untrusted_text) => ({ untrusted_text });
  const citation = {
    repository_id: repoId,
    commit_sha: "a".repeat(40),
    side: "HEAD",
    path: text("src/cache.rs"),
    start_line: 14,
    end_line: 16,
  };
  const part = (number) => ({
    number,
    title: text(`Part ${number}`),
    explanation: [{ text: text(`Sentence ${number}.`), citation }],
  });
  const identity = (review_id) => ({
    review_id,
    repository_id: repoId,
    provider: "github",
    head_commit_sha: "a".repeat(40),
    walkthrough_url: `https://app.example/reviews/${review_id}/walkthrough`,
  });
  const absent = (id, provider, provider_host) => ({
    ok: true,
    data: { ...identity(id), provider, provider_host, walkthrough: null },
  });
  const payloads = {
    [found]: {
      ok: true,
      data: {
        ...identity(found),
        repository_name: text("acme/api"),
        // The server sends the scorecard explanation before the parts here,
        // and the SDK still returns the walkthrough in reading order.
        walkthrough: {
          scorecard_explanation: {
            text: text("Two findings lower code quality."),
            findings: [{ id: findingId, claim: text("Lock is held.") }],
          },
          truncated: false,
          parts: [part(1), part(2)],
          purpose: text("Cache the store reads."),
        },
      },
    },
    [missing]: absent(missing, "github", "github.acme.example"),
    [gitlab]: absent(gitlab, "gitlab", "gitlab.acme.example"),
    [unknown]: absent(unknown, "unknown", "github.com"),
  };
  const observed = [];
  const { baseUrl } = await server(t, (_request, response, seen) => {
    const body = JSON.parse(seen.at(-1).body);
    if (body.method === "initialize")
      return json(response, 200, {
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-11-25" },
      });
    if (body.method === "notifications/initialized") {
      response.writeHead(202);
      return response.end();
    }
    observed.push(body.params);
    const payload = payloads[body.params.arguments.review_id] ?? {
      ok: false,
      error: {
        code: "NOT_AUTHORIZED",
        message: "Review not found",
        retryable: false,
      },
    };
    json(response, 200, {
      jsonrpc: "2.0",
      id: 2,
      result: {
        isError: payload.ok !== true,
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
      },
    });
  });
  const client = new ProoflineClient({ baseUrl, token });

  const read = await client.knowledge.getWalkthrough(found, {
    organization_id: orgId,
  });
  assert.deepEqual(observed.at(-1), {
    name: "get_walkthrough",
    arguments: { review_id: found, organization_id: orgId },
  });
  assert.deepEqual(Object.keys(read.walkthrough), [
    "purpose",
    "purpose_quote",
    "parts",
    "scorecard_explanation",
    "truncated",
  ]);
  assert.equal(
    read.walkthrough.purpose.untrusted_text,
    "Cache the store reads.",
  );
  assert.deepEqual(
    read.walkthrough.parts.map((item) => item.number),
    [1, 2],
  );
  assert.equal(read.walkthrough.parts[0].description, null);
  assert.deepEqual(read.walkthrough.parts[1].explanation[0].citation, citation);
  assert.equal(
    read.walkthrough.scorecard_explanation.findings[0].id,
    findingId,
  );
  assert.equal(read.change_title, null);

  const empty = await client.knowledge.getWalkthrough(missing);
  assert.deepEqual(observed.at(-1).arguments, { review_id: missing });
  assert.equal(empty.walkthrough, null);
  assert.match(empty.message, /choose Write a walkthrough/);
  assert.match(empty.message, /private beta \(PR automation\)/);
  assert.match(empty.message, /Request access for PR automation/);
  assert.doesNotMatch(empty.message, /Merge request/);
  const merge = await client.knowledge.getWalkthrough(gitlab);
  assert.equal(merge.walkthrough, null);
  assert.match(merge.message, /private beta \(Merge request automation\)/);
  assert.match(merge.message, /Request access for Merge request automation/);
  assert.doesNotMatch(merge.message, /PR automation/);
  assert.equal(read.message, null);
  assert.equal(empty.walkthrough_url, identity(missing).walkthrough_url);

  const other = await client.knowledge.getWalkthrough(unknown);
  assert.equal(other.provider, "unknown");
  assert.equal(other.provider_host, "github.com");
  assert.equal(other.walkthrough, null);
  assert.match(other.message, /This review has no stored walkthrough/);
  assert.match(other.message, /In an admitted organization/);
  assert.match(other.message, /an administrator of the organization/);
  assert.match(
    other.message,
    /Settings → Workspace → General & Notifications → Private beta/,
  );
  assert.match(
    other.message,
    /Request access for PR automation on GitHub\.com and GitHub Enterprise Server/,
  );
  assert.match(other.message, /Merge request automation on GitLab/);

  const denied = "00000000-0000-7000-8000-000000000013";
  await assert.rejects(
    client.knowledge.getWalkthrough(denied, { organization_id: orgId }),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:mcp" &&
      error.code === "NOT_AUTHORIZED" &&
      error.detail === "Review not found",
  );
});

const comparedHead = "a".repeat(40);
const comparedBase = "b".repeat(40);

function walkthroughText(untrusted_text, references) {
  return references ? { untrusted_text, references } : { untrusted_text };
}

function storedWalkthrough(overrides = {}) {
  return {
    review_id: reviewId,
    repository_id: repoId,
    provider: "github",
    provider_host: "github.com",
    repository_name: walkthroughText("acme/api"),
    change_title: walkthroughText("Cache the store reads"),
    head_commit_sha: comparedHead,
    walkthrough: {
      purpose: walkthroughText("Cache the store reads in Redis."),
      purpose_quote: walkthroughText("Cache the store reads."),
      parts: [
        {
          number: 1,
          title: walkthroughText("Add the cache module"),
          description: walkthroughText("Wraps Redis reads."),
          explanation: [
            {
              text: walkthroughText("Removed the direct query."),
              citation: {
                repository_id: repoId,
                commit_sha: comparedBase,
                side: "BASE",
                path: walkthroughText("src/cache.rs"),
                start_line: 14,
                end_line: 16,
              },
            },
            {
              text: walkthroughText("Reads go through the cache."),
              citation: {
                repository_id: repoId,
                commit_sha: comparedHead,
                side: "HEAD",
                path: walkthroughText("src/lib.rs"),
                start_line: 3,
                end_line: 3,
              },
            },
          ],
        },
      ],
      scorecard_explanation: {
        text: walkthroughText("One finding lowers code quality."),
        findings: [
          {
            id: findingId,
            claim: walkthroughText("Lock is held while awaiting I/O."),
          },
        ],
      },
      truncated: false,
    },
    walkthrough_url: "https://app.proofline.example/reviews/r/walkthrough",
    message: null,
    ...overrides,
  };
}

test("renderWalkthroughMarkdown renders a stored walkthrough in reading order with pinned citations", () => {
  assert.equal(
    renderWalkthroughMarkdown(storedWalkthrough()),
    [
      "## Cache the store reads",
      "Cache the store reads in Redis.",
      "> Cache the store reads.",
      "### 1. Add the cache module",
      "Wraps Redis reads.",
      `- Removed the direct query. ([src/cache.rs:14-16](https://github.com/acme/api/blob/${comparedBase}/src/cache.rs#L14-L16))\n- Reads go through the cache. ([src/lib.rs:3](https://github.com/acme/api/blob/${comparedHead}/src/lib.rs#L3))`,
      "### Scorecard explanation",
      "One finding lowers code quality.",
      "- Lock is held while awaiting I/O.",
    ].join("\n\n"),
  );
});

test("renderWalkthroughMarkdown links citations on the recorded provider host and keeps others as text", () => {
  const gitlab = renderWalkthroughMarkdown(
    storedWalkthrough({
      provider: "gitlab",
      provider_host: "gitlab.acme.example:8443",
      repository_name: walkthroughText("group/subgroup/project"),
    }),
  );
  assert.ok(
    gitlab.includes(
      `[src/cache.rs:14-16](https://gitlab.acme.example:8443/group/subgroup/project/-/blob/${comparedBase}/src/cache.rs#L14-16)`,
    ),
  );
  assert.ok(
    gitlab.includes(
      `[src/lib.rs:3](https://gitlab.acme.example:8443/group/subgroup/project/-/blob/${comparedHead}/src/lib.rs#L3)`,
    ),
  );
  const belowPath = renderWalkthroughMarkdown(
    storedWalkthrough({
      provider: "gitlab",
      provider_host: "acme.example/gitlab",
    }),
  );
  assert.ok(
    belowPath.includes(
      `[src/lib.rs:3](https://acme.example/gitlab/acme/api/-/blob/${comparedHead}/src/lib.rs#L3)`,
    ),
  );
  for (const provider_host of [
    "acme.example/",
    "acme.example/../gitlab",
    "acme.example/a?b",
  ])
    assert.doesNotMatch(
      renderWalkthroughMarkdown(
        storedWalkthrough({ provider: "gitlab", provider_host }),
      ),
      /\]\(https:/,
    );
  const enterprise = renderWalkthroughMarkdown(
    storedWalkthrough({
      provider: "github",
      provider_host: "github.acme.example",
    }),
  );
  assert.ok(
    enterprise.includes(
      `[src/cache.rs:14-16](https://github.acme.example/acme/api/blob/${comparedBase}/src/cache.rs#L14-L16)`,
    ),
  );
  assert.doesNotMatch(enterprise, /github\.com/);
  const withheld = renderWalkthroughMarkdown(
    storedWalkthrough({ repository_name: null }),
  );
  assert.ok(
    withheld.includes("- Removed the direct query. (src/cache.rs:14-16)"),
  );
  assert.doesNotMatch(withheld, /\]\(https:/);
  const unknown = renderWalkthroughMarkdown(
    storedWalkthrough({ provider: "unknown" }),
  );
  assert.doesNotMatch(unknown, /\]\(https:/);
  const wrongHost = renderWalkthroughMarkdown(
    storedWalkthrough({ provider_host: "evil.example/path" }),
  );
  assert.doesNotMatch(wrongHost, /\]\(https:/);
  const sha256 = storedWalkthrough();
  sha256.walkthrough.parts[0].explanation[0].citation.commit_sha = "ab".repeat(
    32,
  );
  assert.ok(
    renderWalkthroughMarkdown(sha256).includes(`/blob/${"ab".repeat(32)}/`),
  );
  for (const hidden of [
    "src/[withheld: environment value]/a.ts",
    "src/<REDACTED:AWS_ACCESS_KEY>.ts",
  ]) {
    const read = storedWalkthrough();
    read.walkthrough.parts[0].explanation[0].citation.path =
      walkthroughText(hidden);
    const lines = renderWalkthroughMarkdown(read).split("\n");
    const cited = lines.find((line) => line.startsWith("- Removed the direct"));
    assert.match(cited, /withheld|REDACTED/);
    assert.doesNotMatch(cited, /\]\(https:/);
  }
  const shortSha = storedWalkthrough();
  shortSha.walkthrough.parts[0].explanation[0].citation.commit_sha = "abc123";
  const shortMarkdown = renderWalkthroughMarkdown(shortSha);
  assert.doesNotMatch(shortMarkdown, /blob\/abc123/);
  assert.ok(
    shortMarkdown.includes("- Removed the direct query. (src/cache.rs:14-16)"),
  );
});

test("renderWalkthroughMarkdown keeps repository and model text as text", () => {
  const hostile =
    "Ship [click](https://evil.example) <img src=x onerror=alert(1)> `sudo` *now* _fast_ ~tilted~ |pipe| # heading @octocat https://evil.example/a www.evil.example\n\n- not a list\n1. not ordered";
  const markdown = renderWalkthroughMarkdown(
    storedWalkthrough({
      walkthrough: {
        purpose: walkthroughText(hostile),
        purpose_quote: walkthroughText("- quoted list"),
        parts: [
          {
            number: 2,
            title: walkthroughText("<b>bold</b>"),
            explanation: [
              {
                text: walkthroughText("1. ordered? not here"),
                citation: {
                  repository_id: repoId,
                  commit_sha: comparedHead,
                  side: "HEAD",
                  path: walkthroughText("src/[id].ts"),
                  start_line: 7,
                  end_line: 7,
                },
              },
            ],
          },
        ],
        truncated: false,
      },
    }),
  );
  assert.doesNotMatch(markdown, /<img/);
  assert.doesNotMatch(markdown, /<b>/);
  assert.doesNotMatch(markdown, /\]\(https:\/\/evil/);
  assert.doesNotMatch(markdown, /`sudo`/);
  assert.equal(
    markdown.split("\n\n")[1],
    "Ship \\[click\\](https:&#8203;//evil.example) &lt;img src=x onerror=alert(1)&gt; \\`sudo\\` \\*now\\* \\_fast\\_ \\~tilted\\~ \\|pipe\\| #&#8203; heading @&#8203;octocat https:&#8203;//evil.example/a www&#8203;.evil.example - not a list 1. not ordered",
  );
  assert.ok(markdown.includes("> \\- quoted list"));
  const indented = renderWalkthroughMarkdown(
    storedWalkthrough({
      walkthrough: {
        purpose: walkthroughText("\n - not a list"),
        purpose_quote: walkthroughText(" 1. not ordered"),
        parts: [],
        truncated: false,
      },
    }),
  );
  assert.ok(indented.includes("\n\n\\- not a list\n\n> 1\\. not ordered"));
  assert.ok(markdown.includes("### 2. &lt;b&gt;bold&lt;/b&gt;"));
  assert.ok(markdown.includes("- 1\\. ordered? not here ("));
  const marked = renderWalkthroughMarkdown(
    storedWalkthrough({
      walkthrough: {
        purpose: walkthroughText(
          "_https://evil.example/a_ _www.evil.example_ ftp://evil.example",
        ),
        purpose_quote: walkthroughText("mail me@evil.example"),
        parts: [
          {
            number: 1,
            title: null,
            description: walkthroughText("\n/approve"),
            explanation: [],
          },
        ],
        scorecard_explanation: {
          text: walkthroughText("One finding."),
          findings: [
            { id: findingId, claim: walkthroughText("--- not a rule") },
          ],
        },
        truncated: false,
      },
    }),
  );
  assert.ok(
    marked.includes(
      "\\_https:&#8203;//evil.example/a\\_ \\_www&#8203;.evil.example\\_ ftp:&#8203;//evil.example",
    ),
  );
  assert.ok(marked.includes("\n\n> mail me@&#8203;evil.example\n\n"));
  assert.ok(marked.includes("\n\n\\/approve\n\n"));
  assert.ok(marked.endsWith("\n\n- \\--- not a rule"));
  assert.ok(
    markdown.includes(
      `[src/\\[id\\].ts:7](https://github.com/acme/api/blob/${comparedHead}/src/%5Bid%5D.ts#L7)`,
    ),
  );
});

test("both Markdown renderers replace controls and direction marks in text", () => {
  const text = "one\u0000two\u202e three\n\tfour";
  const expected = "one\uFFFDtwo\uFFFD three four";
  const walkthrough = renderWalkthroughMarkdown(
    storedWalkthrough({ change_title: walkthroughText(text) }),
  );
  const review = renderReviewMarkdown({
    id: "review",
    status: "COMPLETED",
    repository_name: text,
    assessment_count: 0,
    assessments: [],
  });
  assert.ok(walkthrough.includes(expected));
  assert.ok(review.includes(expected));
});

test("renderWalkthroughMarkdown links host-built references at their first use only", () => {
  const retry = `https://github.com/acme/api/blob/${comparedHead}/docs/retry.md#L4`;
  const markdown = renderWalkthroughMarkdown(
    storedWalkthrough({
      walkthrough: {
        purpose: walkthroughText(
          "RetryPolicy is documented, and RetryPolicy is tested. Missing stays and script stays.",
          [
            { untrusted_text: "RetryPolicy", url: retry },
            { untrusted_text: "Absent", url: "https://example.com/absent" },
            { untrusted_text: "script", url: "javascript:alert(1)" },
          ],
        ),
        parts: [
          {
            number: 1,
            title: walkthroughText("Use !RetryPolicy", [
              { untrusted_text: "RetryPolicy", url: retry },
            ]),
            explanation: [],
          },
        ],
        truncated: false,
      },
    }),
  );
  assert.equal(
    markdown.split("\n\n")[1],
    `[RetryPolicy](${retry}) is documented, and RetryPolicy is tested. Missing stays and script stays.`,
  );
  assert.ok(markdown.endsWith(`### 1. Use \\![RetryPolicy](${retry})`));
  const awkward = renderWalkthroughMarkdown(
    storedWalkthrough({
      walkthrough: {
        purpose: walkthroughText("See https://evil.example", [
          { untrusted_text: "https:", url: "javascript:alert(1)" },
        ]),
        purpose_quote: walkthroughText("Docs", [
          {
            untrusted_text: "Docs",
            url: "https://example.com/?a=`b`&lt;(c)\\",
          },
        ]),
        parts: [],
        truncated: false,
      },
    }),
  );
  assert.ok(
    awkward.endsWith(
      "See https:&#8203;//evil.example\n\n> [Docs](https://example.com/?a=%60b%60&amp;lt;%28c%29%5C)",
    ),
  );
  assert.doesNotMatch(markdown, /javascript:/i);
  assert.doesNotMatch(markdown, /\[Absent\]/);
  assert.doesNotMatch(markdown, /\[script\]/);
});

// Every kind of address the link builder can receive. `null` means no link.
const linkDestinations = [
  ["https://a.example", "https://a.example/"],
  ["HTTP://A.EXAMPLE:80/x/../y", "http://a.example/y"],
  [" https://a.example/x\n", "https://a.example/x"],
  ["https://[::1]:8443/x", "https://[::1]:8443/x"],
  [
    "https://m\u00fcnchen.example/\u00fc",
    "https://xn--mnchen-3ya.example/%C3%BC",
  ],
  ["https://a.example/p (1)/x", "https://a.example/p%20%281%29/x"],
  ["https://a.example/?q=(a)#(b)", "https://a.example/?q=%28a%29#%28b%29"],
  ["https://a.example/%28x%29?q=%5C", "https://a.example/%28x%29?q=%5C"],
  [
    "https://a.example/`x`?`y`#`z`",
    "https://a.example/%60x%60?%60y%60#%60z%60",
  ],
  ["https://a.example/x\\y", "https://a.example/x/y"],
  ["https://a.example/?q=\\)#\\", "https://a.example/?q=%5C%29#%5C"],
  ["https://a.example/?q=<b>\"'", "https://a.example/?q=%3Cb%3E%22%27"],
  ["https://a.example/?a=1&b=2&copy=3", "https://a.example/?a=1&b=2&copy=3"],
  [
    "https://a.example/&lt;?a=&copy;&#64;#&#x40;",
    "https://a.example/&amp;lt;?a=&amp;copy;&amp;#64;#&amp;#x40;",
  ],
  ["https://a.example/*_~![x]|$?{y}^", "https://a.example/*_~![x]|$?{y}^"],
  ["https://a.example/\u202ex\u200b", "https://a.example/%E2%80%AEx%E2%80%8B"],
  ["javascript:alert(1)", null],
  ["JavaScript:alert(1)", null],
  ["data:text/html,x", null],
  ["mailto:a@a.example", null],
  ["ftp://a.example/x", null],
  ["//a.example/x", null],
  ["/docs", null],
  ["https://", null],
  ["", null],
  [undefined, null],
  [7, null],
];

test("renderWalkthroughMarkdown writes every kind of address as one intact link or none", () => {
  for (const [url, destination] of linkDestinations) {
    const reference = renderWalkthroughMarkdown(
      storedWalkthrough({
        walkthrough: {
          purpose: walkthroughText("See Docs.", [
            { untrusted_text: "Docs", url },
          ]),
          parts: [],
          truncated: false,
        },
      }),
    );
    assert.equal(
      reference.split("\n\n")[1],
      destination === null ? "See Docs." : `See [Docs](${destination}).`,
      `reference ${url}`,
    );
    const page = renderWalkthroughMarkdown(
      storedWalkthrough({ walkthrough: null, walkthrough_url: url }),
    );
    assert.equal(
      page.split("\n\n")[1],
      destination === null
        ? undefined
        : `Open the walkthrough page in the Proofline console: [walkthrough page](${destination}).`,
      `page ${url}`,
    );
  }
  const read = storedWalkthrough();
  read.walkthrough.parts[0].explanation[0].citation.path = walkthroughText(
    "src/(app)/[id]/a&lt;b`c\\d #1?.ts",
  );
  assert.ok(
    renderWalkthroughMarkdown(read).includes(
      `/${comparedBase}/src/%28app%29/%5Bid%5D/a%26lt%3Bb%60c%5Cd%20%231%3F.ts#L14-L16)`,
    ),
  );
});

test("renderReviewMarkdown writes every kind of reviewUrl as one intact link or none", () => {
  const review = {
    id: "review",
    status: "COMPLETED",
    assessment_count: 0,
    assessments: [],
  };
  for (const [reviewUrl, destination] of linkDestinations) {
    const render = () => renderReviewMarkdown(review, { reviewUrl });
    if (reviewUrl !== undefined && typeof reviewUrl !== "string") {
      assert.throws(render, /options\.reviewUrl must be a string/);
      continue;
    }
    const markdown = render();
    if (destination === null) {
      assert.doesNotMatch(markdown, /\]\(/, String(reviewUrl));
    } else {
      assert.ok(
        markdown.includes(`[View in Proofline](${destination})`),
        reviewUrl,
      );
    }
  }
});

test("renderWalkthroughMarkdown reports a missing walkthrough with the console link", () => {
  const message =
    "This review has no stored walkthrough. Open the latest review’s Walkthrough tab in the console and choose Write a walkthrough.";
  assert.equal(
    renderWalkthroughMarkdown(
      storedWalkthrough({
        walkthrough: null,
        message,
        walkthrough_url: "https://app.proofline.example/reviews/r/walkthrough",
      }),
    ),
    [
      "## Cache the store reads",
      message,
      "Open the walkthrough page in the Proofline console: [walkthrough page](https://app.proofline.example/reviews/r/walkthrough).",
    ].join("\n\n"),
  );
  assert.equal(
    renderWalkthroughMarkdown(
      storedWalkthrough({
        walkthrough: null,
        message: null,
        walkthrough_url: "javascript:alert(1)",
      }),
    ),
    "## Cache the store reads",
  );
});

test("renderWalkthroughMarkdown notes truncation with the console link", () => {
  const truncated = storedWalkthrough();
  truncated.walkthrough.truncated = true;
  assert.match(
    renderWalkthroughMarkdown(truncated),
    /\n\nThis walkthrough is truncated\. Read the full walkthrough in the Proofline console: \[walkthrough page\]\(https:\/\/app\.proofline\.example\/reviews\/r\/walkthrough\)\.$/,
  );
  const unreachable = storedWalkthrough({
    walkthrough_url: "mailto:reviewer@acme.example",
  });
  unreachable.walkthrough.truncated = true;
  assert.match(
    renderWalkthroughMarkdown(unreachable),
    /\n\nThis walkthrough is truncated\.$/,
  );
});

test("renderWalkthroughMarkdown rejects a missing read", () => {
  assert.throws(() => renderWalkthroughMarkdown(null), TypeError);
});

test("a REST walkthrough read renders through the same renderer", async (t) => {
  const body = storedWalkthrough();
  delete body.message;
  const fixture = await server(t, (_request, response) =>
    json(response, 200, body),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const read = await client.getWalkthrough({
    path: { org_id: orgId, review_id: reviewId },
  });
  assert.equal(
    renderWalkthroughMarkdown(read),
    renderWalkthroughMarkdown(storedWalkthrough()),
  );
});
