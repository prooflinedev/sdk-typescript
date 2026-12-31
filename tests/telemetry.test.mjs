import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const token = "plp_customer_canary_4114";
const reviewRoute = "/api/v1/organizations/{org_id}/reviews/{review_id}";

async function server(t, handler) {
  let calls = 0;
  const http = createServer(async (request, response) => {
    for await (const _ of request);
    calls += 1;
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
  return `http://127.0.0.1:${http.address().port}`;
}

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

function recorder() {
  const events = [];
  return { events, onRequest: (event) => events.push(event) };
}

test("a retried read reports each attempt under its route template", async (t) => {
  const baseUrl = await server(t, (_request, response, calls) =>
    calls === 1
      ? json(response, 429, { detail: "slow down" }, { "Retry-After": "0" })
      : json(response, 200, { id: reviewId }),
  );
  const { events, onRequest } = recorder();
  const client = new ProoflineClient({ baseUrl, token, onRequest });
  await client.getReview({
    path: { org_id: orgId, review_id: reviewId },
    query: { include: "private-value" },
  });

  assert.equal(events.length, 2);
  assert.deepEqual(
    events.map(({ durationMs: _, ...rest }) => rest),
    [
      {
        method: "GET",
        route: reviewRoute,
        status: 429,
        attempt: 0,
        outcome: "retry",
        retryInMs: 0,
      },
      {
        method: "GET",
        route: reviewRoute,
        status: 200,
        attempt: 1,
        outcome: "success",
      },
    ],
  );
  for (const event of events) {
    assert.equal(typeof event.durationMs, "number");
    assert(event.durationMs >= 0);
    assert(Object.isFrozen(event));
  }
  // The route is a template: no token, IDs or query values reach telemetry.
  const serialized = JSON.stringify(events);
  for (const secret of [token, orgId, reviewId, "private-value"])
    assert(!serialized.includes(secret), `${secret} leaked into an event`);
});

test("a refused mutation reports one error with the thrown problem type", async (t) => {
  const baseUrl = await server(t, (_request, response) =>
    json(
      response,
      503,
      { type: "urn:proofline:unavailable", detail: "maintenance" },
      { "Retry-After": "0" },
    ),
  );
  const { events, onRequest } = recorder();
  const client = new ProoflineClient({ baseUrl, token, onRequest });
  let thrown;
  await assert.rejects(
    client.rerunReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => {
      thrown = error;
      return error instanceof ProoflineError && error.status === 503;
    },
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].method, "POST");
  assert.equal(events[0].route, `${reviewRoute}/rerun`);
  assert.equal(events[0].status, 503);
  assert.equal(events[0].outcome, "error");
  assert.equal(events[0].errorType, thrown.type);
  assert.equal("retryInMs" in events[0], false);
});

test("a read that runs out of retries ends with one error event", async (t) => {
  const baseUrl = await server(t, (_request, response) =>
    json(response, 429, { detail: "busy" }, { "Retry-After": "0" }),
  );
  const { events, onRequest } = recorder();
  const client = new ProoflineClient({ baseUrl, token, onRequest });
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) => error instanceof ProoflineError && error.status === 429,
  );
  assert.deepEqual(
    events.map((event) => [event.attempt, event.outcome]),
    [
      [0, "retry"],
      [1, "retry"],
      [2, "retry"],
      [3, "error"],
    ],
  );
});

test("an unreachable API reports status 0 and the transport problem", async () => {
  // Take a free port, then close it so connections to it are refused.
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const { events, onRequest } = recorder();
  const client = new ProoflineClient({
    baseUrl: `http://127.0.0.1:${port}`,
    token,
    onRequest,
  });
  await assert.rejects(
    client.getReview({ path: { org_id: orgId, review_id: reviewId } }),
    (error) =>
      error instanceof ProoflineError &&
      error.type === "urn:proofline:sdk:transport",
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].status, 0);
  assert.equal(events[0].outcome, "error");
  assert.equal(events[0].errorType, "urn:proofline:sdk:transport");
});

test("a failing hook never changes the request outcome", async (t) => {
  const baseUrl = await server(t, (_request, response) =>
    json(response, 200, { id: reviewId }),
  );
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.off("unhandledRejection", onUnhandled));

  for (const onRequest of [
    () => {
      throw new Error("metrics backend down");
    },
    async () => {
      throw new Error("async exporter down");
    },
  ]) {
    const client = new ProoflineClient({ baseUrl, token, onRequest });
    const review = await client.getReview({
      path: { org_id: orgId, review_id: reviewId },
    });
    assert.equal(review.id, reviewId);
  }
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(unhandled, []);
});

test("onRequest must be a function", () => {
  for (const onRequest of ["log", 1, {}, null])
    assert.throws(
      () =>
        new ProoflineClient({
          baseUrl: "https://proofline.sh",
          token,
          onRequest,
        }),
      { name: "TypeError", message: "onRequest must be a function" },
    );
  assert.doesNotThrow(
    () =>
      new ProoflineClient({
        baseUrl: "https://proofline.sh",
        token,
        onRequest: undefined,
      }),
  );
});
