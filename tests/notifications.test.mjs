import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-00000000000a";
const path = `/v2/orgs/${orgId}/notification-defaults`;
const token = "plp_notification_test_token";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const entry = (enabled, catalog_default = true, kind = "CREDITS_LOW") => ({
  kind,
  catalog_default,
  enabled,
});
const snapshot = (revision, defaults, etag = `"${revision}"`) => ({
  body: { revision, defaults },
  headers: etag === null ? {} : { ETag: etag },
});
const refusal = (status) => ({
  status,
  body: { type: "about:blank", title: "Refused", detail: "Refused." },
});

// Answers each request with the next reply; "hang" never answers.
async function fixture(t, replies, options = {}) {
  const calls = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    calls.push({
      method: request.method,
      url: request.url,
      ifMatch: request.headers["if-match"],
      key: request.headers["idempotency-key"],
      body,
    });
    const reply = replies[calls.length - 1] ?? refusal(599);
    if (reply === "hang") return;
    response.writeHead(reply.status ?? 200, {
      "Content-Type": "application/json",
      ...reply.headers,
    });
    response.end(JSON.stringify(reply.body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const client = new ProoflineClient({
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    token,
    ...options,
  });
  return {
    calls,
    methods: () => calls.map((call) => call.method),
    update: (enabled, extra, kind = "CREDITS_LOW") =>
      client.updateNotificationDefault(orgId, kind, enabled, extra),
  };
}

for (const [name, before, desired, effective] of [
  ["sets true", null, true, true],
  ["sets false", true, false, false],
  ["clears with null", false, null, true],
]) {
  test(`${name} with If-Match and a new Idempotency-Key`, async (t) => {
    const server = await fixture(t, [
      snapshot("r1", [entry(before)], '"etag-1"'),
      snapshot("r2", [entry(desired)]),
    ]);
    const result = await server.update(desired);
    assert.deepEqual(result, {
      defaults: { revision: "r2", defaults: [entry(desired)] },
      revision: "r2",
      etag: '"r2"',
      kind: "CREDITS_LOW",
      enabled: desired,
      effectiveEnabled: effective,
      written: true,
      conflicts: 0,
    });
    const [read, write] = server.calls;
    assert.deepEqual([read.method, read.url], ["GET", path]);
    assert.deepEqual([write.method, write.url], ["PATCH", path]);
    assert.equal(write.ifMatch, '"etag-1"');
    assert.match(write.key, uuid);
    assert.deepEqual(JSON.parse(write.body), {
      kind: "CREDITS_LOW",
      enabled: desired,
    });
  });
}

test("skips the write when the saved default already matches", async (t) => {
  for (const [saved, desired] of [
    [entry(true, false), true],
    [entry(false), false],
    [entry(null), null],
    [{ kind: "CREDITS_LOW", catalog_default: false }, null],
  ]) {
    const server = await fixture(t, [snapshot("r1", [saved], null)]);
    const result = await server.update(desired);
    assert.equal(result.written, false);
    assert.equal(result.etag, '"r1"');
    assert.equal(result.effectiveEnabled, desired ?? saved.catalog_default);
    assert.deepEqual(server.methods(), ["GET"]);
  }
});

test("sends an unlisted kind so the server can refuse it", async (t) => {
  const server = await fixture(t, [snapshot("r1", []), refusal(400)]);
  await assert.rejects(server.update(null, {}, "WEEKLY_SUMMARY"), {
    status: 400,
  });
  assert.deepEqual(server.methods(), ["GET", "PATCH"]);
});

test("re-reads on 412 and writes with a new key", async (t) => {
  const server = await fixture(t, [
    snapshot("r1", [entry(null)]),
    refusal(412),
    snapshot("r2", [entry(false)]),
    snapshot("r3", [entry(true)]),
  ]);
  const result = await server.update(true);
  assert.equal(result.written, true);
  assert.equal(result.conflicts, 1);
  const [, first, , second] = server.calls;
  assert.deepEqual([first.ifMatch, second.ifMatch], ['"r1"', '"r2"']);
  assert.notEqual(first.key, second.key);
});

test("stops after a 412 when another writer made the same change", async (t) => {
  const server = await fixture(t, [
    snapshot("r1", [entry(null)]),
    refusal(412),
    snapshot("r2", [entry(true)]),
  ]);
  const result = await server.update(true);
  assert.equal(result.written, false);
  assert.equal(result.conflicts, 1);
  assert.deepEqual(server.methods(), ["GET", "PATCH", "GET"]);
});

test("gives up after maxConflicts", async (t) => {
  const read = snapshot("r1", [entry(null)]);
  const server = await fixture(t, [read, refusal(412), read, refusal(412)]);
  await assert.rejects(server.update(true, { maxConflicts: 1 }), {
    status: 412,
  });
  assert.equal(server.calls.length, 4);
});

for (const [name, failure, options] of [
  ["429", refusal(429)],
  ["502", refusal(502)],
  ["503", refusal(503)],
  ["504", refusal(504)],
  ["a client timeout", "hang", { requestTimeoutMs: 250 }],
]) {
  test(`resends the same write after ${name}`, async (t) => {
    const server = await fixture(
      t,
      [snapshot("r1", [entry(null)]), failure, snapshot("r2", [entry(true)])],
      options,
    );
    assert.equal((await server.update(true)).written, true);
    assert.deepEqual(server.methods(), ["GET", "PATCH", "PATCH"]);
    assert.deepEqual(server.calls[1], server.calls[2]);
  });
}

test("gives up after maxRetries, always with one key", async (t) => {
  const server = await fixture(t, [
    snapshot("r1", [entry(null)]),
    refusal(503),
    refusal(503),
  ]);
  await assert.rejects(server.update(true, { maxRetries: 1 }), { status: 503 });
  assert.deepEqual(server.methods(), ["GET", "PATCH", "PATCH"]);
  assert.equal(server.calls[1].key, server.calls[2].key);
});

test("does not resend a decided refusal", async (t) => {
  for (const status of [403, 409, 422, 500]) {
    const server = await fixture(t, [
      snapshot("r1", [entry(null)]),
      refusal(status),
    ]);
    await assert.rejects(server.update(true), { status });
    assert.deepEqual(server.methods(), ["GET", "PATCH"]);
  }
});

test("rejects a response outside the contract", async (t) => {
  const good = [entry(null)];
  for (const replies of [
    [snapshot("r1", good, 'W/"r1"')],
    [snapshot("r1", good, "r1")],
    [snapshot("r1", good, '""')],
    [snapshot("r1", good, '"r 1"')],
    [snapshot("", good, '"r1"')],
    [snapshot("r1", [entry(null), entry(true)])],
    [snapshot("r1", [entry(null, "yes")])],
    [snapshot("r1", [entry("yes")])],
    // A 200 write that did not record the requested value.
    [snapshot("r1", good), snapshot("r2", [entry(false)])],
  ]) {
    const server = await fixture(t, replies);
    await assert.rejects(server.update(true), (error) => {
      assert.ok(error instanceof ProoflineError);
      assert.equal(error.type, "urn:proofline:sdk:invalid-response");
      return true;
    });
    assert.equal(server.calls.length, replies.length);
  }
});

test("rejects invalid arguments before any request", async (t) => {
  const server = await fixture(t, []);
  for (const [enabled, options, kind] of [
    [true, {}, "NOT_A_KIND"],
    [true, {}, "toString"],
    [true, {}, ["CREDITS_LOW"]],
    [1],
    ["true"],
    [undefined],
    [true, { maxConflicts: -1 }],
    [true, { maxConflicts: 11 }],
    [true, { maxRetries: 1.5 }],
    [true, { maxRetries: true }],
  ])
    await assert.rejects(server.update(enabled, options, kind), TypeError);
  const client = new ProoflineClient({ token });
  await assert.rejects(
    client.updateNotificationDefault("not-a-uuid", "CREDITS_LOW", true),
    TypeError,
  );
  assert.deepEqual(server.calls, []);
});
