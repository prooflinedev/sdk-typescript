import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import {
  GitHubActionsCredentials,
  ProoflineClient,
  ProoflineError,
} from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const foreignOrgId = "00000000-0000-7000-8000-00000000000f";
const reviewId = "00000000-0000-7000-8000-000000000002";
const head = "a".repeat(40);
const runnerBearer = "runner-bearer-canary-7719";
const responseCanary = "private-response-canary-7719";
const exchangePath = "/api/v1/ci/github-actions/credentials";
const reviewPath = `/api/v1/organizations/${orgId}/reviews/${reviewId}`;
const HOUR = 60 * 60_000;

async function server(t, handler) {
  const calls = [];
  const http = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    calls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      body: Buffer.concat(chunks).toString("utf8"),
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

function withEnvironment(t, name, value) {
  const previous = process.env[name];
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
  const set = (next) => {
    if (next === undefined) delete process.env[name];
    else process.env[name] = next;
  };
  set(value);
  return set;
}

/**
 * A runner that issues numbered identities, as GitHub issues a new OIDC token
 * for each request, and the job environment that points at it.
 */
async function runner(t, handler) {
  const fixture = await server(
    t,
    handler ??
      ((_, response, calls) =>
        json(response, 200, { value: `identity-${calls.length}` })),
  );
  const requestUrl = `${fixture.baseUrl}/_apis/idtoken?api-version=2.0`;
  withEnvironment(t, "ACTIONS_ID_TOKEN_REQUEST_URL", requestUrl);
  withEnvironment(t, "ACTIONS_ID_TOKEN_REQUEST_TOKEN", runnerBearer);
  withEnvironment(t, "PROOFLINE_BASE_URL", undefined);
  withEnvironment(t, "PROOFLINE_TOKEN", undefined);
  return fixture;
}

/**
 * Proofline's exchange and one review. Each exchange grants a numbered token
 * for `lifetimes`' next entry, or for an hour once they run out.
 */
async function proofline(t, lifetimes = [], refuse = () => false) {
  let granted = 0;
  const fixture = await server(t, (request, response) => {
    if (refuse(request, response)) return;
    if (!request.url.startsWith(exchangePath))
      return json(response, 200, { id: reviewId });
    granted += 1;
    json(response, 200, {
      organization_id: orgId,
      token: `plp_ci_${granted}`,
      expires_at: new Date(
        Date.now() + (lifetimes[granted - 1] ?? HOUR),
      ).toISOString(),
    });
  });
  const exchanges = () =>
    fixture.calls.filter(({ url }) => url.startsWith(exchangePath));
  const reads = () => fixture.calls.filter(({ url }) => url === reviewPath);
  return { ...fixture, exchanges, reads };
}

const read = (client) =>
  client.getReview({ path: { org_id: orgId, review_id: reviewId } });

test("a job signs in with its runner identity and reads with the exchanged token", async (t) => {
  const issuer = await runner(t);
  const service = await proofline(t);
  const credentials = await GitHubActionsCredentials.exchange({
    baseUrl: service.baseUrl,
    pullRequestHead: head,
  });
  assert.equal(credentials.organizationId, orgId);
  assert.equal(credentials.origin, service.baseUrl);
  // The runner's own query is kept, and the audience is this origin's CI routes.
  assert.deepEqual(issuer.calls, [
    {
      method: "GET",
      url: `/_apis/idtoken?api-version=2.0&audience=${encodeURIComponent(`${service.baseUrl}/ci`)}`,
      authorization: `Bearer ${runnerBearer}`,
      body: "",
    },
  ]);
  assert.deepEqual(service.calls, [
    {
      method: "POST",
      url: `${exchangePath}?pull_request_head=${head}`,
      authorization: "Bearer identity-1",
      body: "",
    },
  ]);

  const client = new ProoflineClient({
    baseUrl: service.baseUrl,
    token: credentials,
  });
  assert.equal((await read(client)).id, reviewId);
  assert.equal((await read(client)).id, reviewId);
  assert.deepEqual(
    service.reads().map(({ authorization }) => authorization),
    ["Bearer plp_ci_1", "Bearer plp_ci_1"],
  );
  assert.equal(issuer.calls.length, 1);

  // Nothing printable holds the runner's bearer, the identity or the token.
  const printed = `${inspect(credentials, { depth: 8, showHidden: true })}${JSON.stringify(credentials)}${String(credentials)}`;
  for (const secret of [runnerBearer, "identity-1", "plp_ci_1"])
    assert(!printed.includes(secret));

  // Without a head the exchange verifies none, and the origin follows the environment.
  withEnvironment(t, "PROOFLINE_BASE_URL", service.baseUrl);
  const unpinned = await GitHubActionsCredentials.exchange();
  assert.equal(unpinned.origin, service.baseUrl);
  assert.equal(service.exchanges().at(-1).url, exchangePath);
  await read(new ProoflineClient({ token: unpinned }));
  assert.equal(service.reads().at(-1).authorization, "Bearer plp_ci_2");
});

test("a token is renewed five minutes before it expires, once for concurrent requests", async (t) => {
  const issuer = await runner(t);
  let onRead = () => false;
  const service = await proofline(
    t,
    [HOUR, HOUR, 60_000],
    (request, response) =>
      request.url === reviewPath ? onRead(response) : false,
  );
  // Move the client's clock without waiting. Timers still run in real time.
  const real = performance.now.bind(performance);
  let elapsed = 0;
  t.mock.method(performance, "now", () => real() + elapsed);

  const client = new ProoflineClient({
    baseUrl: service.baseUrl,
    token: await GitHubActionsCredentials.exchange({
      baseUrl: service.baseUrl,
      pullRequestHead: head,
    }),
  });
  elapsed = 55 * 60_000 - 5_000;
  await read(client);
  assert.equal(service.exchanges().length, 1);
  assert.equal(service.reads().at(-1).authorization, "Bearer plp_ci_1");

  elapsed = 55 * 60_000 + 5_000;
  await Promise.all(Array.from({ length: 5 }, () => read(client)));
  // One new identity and the same head, shared by all five requests.
  assert.deepEqual(
    service.exchanges().map(({ url, authorization }) => [url, authorization]),
    [
      [`${exchangePath}?pull_request_head=${head}`, "Bearer identity-1"],
      [`${exchangePath}?pull_request_head=${head}`, "Bearer identity-2"],
    ],
  );
  assert.deepEqual(
    service
      .reads()
      .slice(-5)
      .map(({ authorization }) => authorization),
    Array.from({ length: 5 }, () => "Bearer plp_ci_2"),
  );
  await read(client);
  assert.equal(issuer.calls.length, 2);

  // A token that comes due while a read waits out a 503 is renewed for the retry.
  onRead = (response) => {
    onRead = () => false;
    elapsed += 55 * 60_000;
    json(response, 503, {}, { "Retry-After": "0" });
    return true;
  };
  await read(client);
  assert.deepEqual(
    service
      .reads()
      .slice(-2)
      .map(({ authorization }) => authorization),
    ["Bearer plp_ci_2", "Bearer plp_ci_3"],
  );
  assert.equal(service.exchanges().length, 3);

  // The third token lasts a minute, so it is renewed at half its lifetime.
  elapsed += 25_000;
  await read(client);
  assert.equal(service.exchanges().length, 3);
  elapsed += 10_000;
  await read(client);
  assert.equal(service.exchanges().length, 4);
  assert.equal(service.reads().at(-1).authorization, "Bearer plp_ci_4");
});

test("a refused or foreign renewal fails the request without sending the old token", async (t) => {
  await runner(t);
  let mode = "granted";
  const service = await proofline(t, [0], (request, response) => {
    if (!request.url.startsWith(exchangePath) || mode === "granted")
      return false;
    if (mode === "refused")
      json(response, 403, {
        type: "https://proofline.test/problems/forbidden",
        title: "forbidden",
        status: 403,
        detail: `the pull request's head is now ${"b".repeat(40)}; rerun the job`,
      });
    else
      json(response, 200, {
        organization_id: foreignOrgId,
        token: "plp_ci_foreign",
        expires_at: new Date(Date.now() + HOUR).toISOString(),
      });
    return true;
  });
  // The first token has already expired, so the next request must renew it.
  const credentials = await GitHubActionsCredentials.exchange({
    baseUrl: service.baseUrl,
    pullRequestHead: head,
  });
  const client = new ProoflineClient({
    baseUrl: service.baseUrl,
    token: credentials,
  });

  mode = "refused";
  await assert.rejects(
    read(client),
    (error) =>
      error instanceof ProoflineError &&
      error.status === 403 &&
      error.type === "https://proofline.test/problems/forbidden" &&
      error.detail.includes("rerun the job"),
  );
  // A wait reports a refused renewal as it reports any other refusal.
  await assert.rejects(
    client.waitForReview(orgId, reviewId, { timeoutMs: 1_000 }),
    (error) => error instanceof ProoflineError && error.status === 403,
  );
  mode = "foreign";
  await assert.rejects(
    read(client),
    (error) =>
      error instanceof ProoflineError &&
      error.status === 0 &&
      error.type === "urn:proofline:sdk:invalid-response" &&
      error.detail === "the renewed credentials name another organization",
  );
  assert.equal(service.reads().length, 0);
  assert.equal(credentials.organizationId, orgId);

  // A failed renewal leaves the credentials able to renew.
  mode = "granted";
  await read(client);
  assert.deepEqual(
    service.reads().map(({ authorization }) => authorization),
    ["Bearer plp_ci_2"],
  );
});

test("a job without id-token: write is told so before any request", async (t) => {
  const issuer = await runner(t);
  const service = await proofline(t);
  const options = { baseUrl: service.baseUrl };
  const setUrl = withEnvironment(t, "ACTIONS_ID_TOKEN_REQUEST_URL", undefined);
  const setBearer = withEnvironment(
    t,
    "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
    runnerBearer,
  );
  const requestUrl = `${issuer.baseUrl}/_apis/idtoken`;
  for (const [url, bearer] of [
    [undefined, runnerBearer],
    [requestUrl, undefined],
    [requestUrl, ""],
    ["", ""],
  ]) {
    setUrl(url);
    setBearer(bearer);
    await assert.rejects(
      GitHubActionsCredentials.exchange(options),
      (error) =>
        error instanceof TypeError &&
        error.message.includes("permissions: id-token: write"),
    );
  }

  // An address that could leak the runner's bearer is refused without echoing it.
  setBearer(runnerBearer);
  for (const url of [
    "http://runner.example/idtoken?sig=url-canary",
    "https://user:url-canary@runner.example/idtoken",
    "https://runner.example/idtoken#url-canary",
    "not a url-canary",
  ]) {
    setUrl(url);
    await assert.rejects(
      GitHubActionsCredentials.exchange(options),
      (error) =>
        error instanceof TypeError &&
        error.message.startsWith("ACTIONS_ID_TOKEN_REQUEST_URL must be") &&
        !error.message.includes("url-canary"),
    );
  }
  setUrl(requestUrl);
  setBearer(`${runnerBearer}\nX-Injected: 1`);
  await assert.rejects(
    GitHubActionsCredentials.exchange(options),
    (error) =>
      error instanceof TypeError &&
      error.message.startsWith("ACTIONS_ID_TOKEN_REQUEST_TOKEN must be") &&
      !error.message.includes(runnerBearer),
  );

  setBearer(runnerBearer);
  for (const pullRequestHead of [
    "main",
    head.slice(1),
    "A".repeat(40),
    `${head}\n`,
    "",
  ]) {
    await assert.rejects(
      GitHubActionsCredentials.exchange({ ...options, pullRequestHead }),
      (error) =>
        error instanceof TypeError &&
        error.message.startsWith("pullRequestHead must be"),
    );
  }
  await assert.rejects(
    GitHubActionsCredentials.exchange({ ...options, requestTimeoutMs: 0 }),
    TypeError,
  );
  await assert.rejects(
    GitHubActionsCredentials.exchange({ baseUrl: "http://customer.example" }),
    (error) => error.message.startsWith("baseUrl must be"),
  );
  assert.equal(issuer.calls.length, 0);
  assert.equal(service.calls.length, 0);
});

test("a runner that issues no token is told apart from Proofline, without its response", async (t) => {
  const elsewhere = await server(t, (_, response) =>
    json(response, 200, { value: "identity-from-elsewhere" }),
  );
  let mode;
  const issuer = await runner(t, (_, response) => {
    if (mode === "refused") return json(response, 500, { responseCanary });
    if (mode === "redirect")
      return json(response, 302, {}, { Location: elsewhere.baseUrl });
    if (mode === "silent") return;
    response.writeHead(200, { "Content-Type": "application/json" });
    if (mode === "text") return response.end(responseCanary);
    if (mode === "no-value")
      return response.end(JSON.stringify({ token: responseCanary }));
    if (mode === "spaced")
      return response.end(JSON.stringify({ value: `${responseCanary} 1` }));
    if (mode === "invalid-utf8") return response.end(Buffer.from([0xff]));
    response.end(JSON.stringify({ value: "x".repeat(64 * 1024) }));
  });
  const service = await proofline(t);
  const details = {
    refused:
      "GitHub Actions refused to issue the job's OIDC token with HTTP 500",
    redirect:
      "GitHub Actions refused to issue the job's OIDC token with HTTP 302",
    silent:
      "GitHub Actions did not issue the job's OIDC token within its timeout",
  };
  for (mode of [
    "refused",
    "redirect",
    "silent",
    "text",
    "no-value",
    "spaced",
    "invalid-utf8",
    "oversize",
  ]) {
    const before = issuer.calls.length;
    const started = performance.now();
    await assert.rejects(
      GitHubActionsCredentials.exchange({
        baseUrl: service.baseUrl,
        requestTimeoutMs: 100,
      }),
      (error) =>
        error instanceof ProoflineError &&
        error.status === 0 &&
        error.type === "urn:proofline:sdk:github-actions" &&
        error.detail ===
          (details[mode] ??
            "GitHub Actions sent a malformed OIDC token response") &&
        !inspect(error).includes(responseCanary) &&
        !error.detail.includes(responseCanary),
      mode,
    );
    assert(performance.now() - started < 2_000, mode);
    assert.equal(issuer.calls.length, before + 1, mode);
  }
  // The runner's bearer followed no redirect, and Proofline was never asked.
  assert.equal(elsewhere.calls.length, 0);
  assert.equal(service.calls.length, 0);
});

test("a refused exchange keeps the server's problem and is sent once", async (t) => {
  await runner(t);
  const elsewhere = await server(t, (_, response) =>
    json(response, 200, { id: reviewId }),
  );
  let mode;
  const service = await proofline(t, [], (request, response) => {
    if (mode === "forbidden")
      json(response, 403, {
        type: "https://proofline.test/problems/forbidden",
        title: "forbidden",
        status: 403,
        // A refusal that repeats the runner identity has it redacted.
        detail: `refused ${request.headers.authorization}`,
      });
    else if (mode === "unavailable")
      json(response, 503, {}, { "Retry-After": "0" });
    else if (mode === "redirect")
      json(response, 307, {}, { Location: `${elsewhere.baseUrl}/x` });
    else if (mode === "silent") return true;
    else {
      const granted = {
        organization_id: orgId,
        token: responseCanary,
        expires_at: "2099-01-01T00:00:00Z",
      };
      json(
        response,
        200,
        {
          array: [granted],
          "no-organization": { ...granted, organization_id: "acme" },
          "no-token": { ...granted, token: undefined },
          "spaced-token": { ...granted, token: `${responseCanary} 1` },
          "no-expiry": { ...granted, expires_at: undefined },
          "local-time": { ...granted, expires_at: "2099-01-01T00:00:00+01:00" },
          "not-a-time": { ...granted, expires_at: "9999-99-99T99:99:99Z" },
        }[mode],
      );
    }
    return true;
  });
  const exchange = (requestTimeoutMs = 30_000) =>
    GitHubActionsCredentials.exchange({
      baseUrl: service.baseUrl,
      requestTimeoutMs,
    });

  mode = "forbidden";
  const refusal = await exchange().catch((error) => error);
  assert(refusal instanceof ProoflineError);
  assert.equal(refusal.status, 403);
  assert.equal(refusal.type, "https://proofline.test/problems/forbidden");
  assert.equal(refusal.title, "forbidden");
  assert.equal(service.calls.at(-1).authorization, "Bearer identity-1");
  assert.equal(refusal.detail, "refused Bearer [redacted]");
  assert(!inspect(refusal).includes("identity-1"));

  for (const [next, status] of [
    ["unavailable", 503],
    ["redirect", 307],
  ]) {
    mode = next;
    const before = service.calls.length;
    await assert.rejects(
      exchange(),
      (error) => error instanceof ProoflineError && error.status === status,
    );
    assert.equal(service.calls.length, before + 1, mode);
  }
  assert.equal(elsewhere.calls.length, 0);

  mode = "silent";
  await assert.rejects(
    exchange(100),
    (error) =>
      error instanceof ProoflineError &&
      error.status === 0 &&
      error.type === "urn:proofline:sdk:transport",
  );

  for (mode of [
    "array",
    "no-organization",
    "no-token",
    "spaced-token",
    "no-expiry",
    "local-time",
    "not-a-time",
  ]) {
    await assert.rejects(
      exchange(),
      (error) =>
        error instanceof ProoflineError &&
        error.status === 0 &&
        error.type === "urn:proofline:sdk:invalid-response" &&
        error.detail === "the credential exchange response is malformed" &&
        !inspect(error).includes(responseCanary),
      mode,
    );
  }
});

test("credentials stay on the origin that issued them", async (t) => {
  await runner(t);
  const service = await proofline(t);
  const other = await proofline(t);
  const credentials = await GitHubActionsCredentials.exchange({
    baseUrl: service.baseUrl,
  });
  const refused = (error) =>
    error instanceof TypeError &&
    error.message ===
      "baseUrl must be the origin that issued the GitHub Actions credentials";
  assert.throws(
    () => new ProoflineClient({ baseUrl: other.baseUrl, token: credentials }),
    refused,
  );
  // PROOFLINE_BASE_URL may have changed since the exchange read it.
  withEnvironment(t, "PROOFLINE_BASE_URL", other.baseUrl);
  assert.throws(() => new ProoflineClient({ token: credentials }), refused);
  assert.equal(other.calls.length, 0);
  // A stored token in the environment does not replace explicit credentials.
  withEnvironment(t, "PROOFLINE_TOKEN", "plp_stored_token");
  await read(
    new ProoflineClient({ baseUrl: service.baseUrl, token: credentials }),
  );
  assert.equal(service.reads().at(-1).authorization, "Bearer plp_ci_1");
});

test("the README's job compiles against the public declarations", async (t) => {
  const work = await mkdtemp(join(tmpdir(), "sdk-github-actions-types-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const readme = await readFile(
    new URL("../README.md", import.meta.url),
    "utf8",
  );
  const documented = readme
    .split("```typescript\n")
    .map((block) => block.split("\n```")[0])
    .filter((block) => block.includes("GitHubActionsCredentials.exchange("));
  assert.equal(documented.length, 1);
  const fixture = join(work, "consumer.mts");
  await writeFile(
    fixture,
    `${documented[0].replace('"@proofline/sdk"', JSON.stringify(entry))}
import type { ClientOptions, GitHubActionsOptions, ReviewOutcome } from ${JSON.stringify(entry)};
const options: GitHubActionsOptions = { baseUrl: "https://proofline.sh", requestTimeoutMs: 5_000 };
const clientOptions: ClientOptions = { token: await GitHubActionsCredentials.exchange(options) };
const typed: ReviewOutcome = outcome;
console.log(clientOptions, typed);
// @ts-expect-error Credentials come only from an exchange.
new GitHubActionsCredentials();
// @ts-expect-error Only a job's credentials renew a token; a look-alike is refused.
new ProoflineClient({ token: { origin: "https://proofline.sh", organizationId: "", token: async () => "" } });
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
