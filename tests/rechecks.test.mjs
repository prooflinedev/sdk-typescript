import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ProoflineClient, ProoflineError } from "../dist/index.js";
import { waitForRecheck } from "../dist/rechecks.js";

const orgId = "00000000-0000-7000-8000-00000000000a";
const subjectId = "00000000-0000-7000-8000-00000000000b";
const recordId = "00000000-0000-7000-8000-00000000000c";
const token = "plp_recheck_test_token";

function receipt(subject = "finding", outcome = "pending") {
  return {
    subject,
    subject_id: subjectId,
    commit_sha: "a".repeat(40),
    record: {
      kind: subject === "fix" ? "fix_recheck" : "review",
      id: recordId,
    },
    outcome,
    reason: null,
    started_at: "2026-12-01T10:00:00Z",
  };
}

function json(response, body, status = 200, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(body));
}

async function fixture(t, handler, options = {}) {
  const calls = [];
  let activeRequests = 0;
  let maxActiveRequests = 0;
  const server = createServer((request, response) => {
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
    response.once("close", () => {
      activeRequests -= 1;
    });
    calls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
    });
    handler(request, response, calls.length);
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
  const clientOptions = {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    token,
    ...options,
  };
  const client = new ProoflineClient(clientOptions);
  return {
    client,
    calls,
    get activeRequests() {
      return activeRequests;
    },
    get maxActiveRequests() {
      return maxActiveRequests;
    },
  };
}

// Polling unit tests use one virtual timeline for both reads and sleeps.
function clock() {
  let now = 0;
  const waits = [];
  return {
    now: () => now,
    sleep: async (delay) => {
      waits.push(delay);
      now += delay;
    },
    waits,
    advance: (milliseconds) => {
      now += milliseconds;
    },
  };
}

function pollingFixture(handler) {
  const timing = clock();
  const calls = [];
  const read = async (parameters, deadline) => {
    calls.push({ parameters: structuredClone(parameters), deadline });
    return handler(calls.length, timing, deadline);
  };
  return {
    timing,
    calls,
    wait: (attempt, options) =>
      waitForRecheck(read, orgId, attempt, options, timing),
  };
}

function protocol(error) {
  return (
    error instanceof ProoflineError &&
    error.type === "urn:proofline:sdk:invalid-response"
  );
}

test("waitForRecheck follows the exact finding/fix attempt and preserves terminal outcomes", async (t) => {
  for (const subject of ["finding", "fix"]) {
    for (const outcome of ["found", "not_found", "not_established"]) {
      await t.test(`${subject}: ${outcome}`, async () => {
        const attempt = receipt(subject);
        const newer = {
          ...attempt,
          commit_sha: "b".repeat(40),
          outcome: "not_found",
        };
        const otherRecord = {
          ...attempt,
          record: { ...attempt.record, id: orgId },
          outcome: "found",
        };
        const otherSubject = {
          ...attempt,
          subject_id: orgId,
          outcome: "found",
        };
        const final = {
          ...attempt,
          outcome,
          reason: "recorded engine explanation",
        };
        const { wait, calls, timing } = pollingFixture((count) => ({
          rechecks: [
            newer,
            otherRecord,
            otherSubject,
            count === 1 ? attempt : final,
          ],
        }));
        const result = await wait(attempt);
        assert.equal(result.status, "COMPLETED");
        assert.deepEqual(result.recheck, final);
        assert.equal(result.reason, null);
        assert.deepEqual(timing.waits, [5000]);
        assert.equal(calls.length, 2);
        for (const call of calls) {
          assert.deepEqual(call.parameters, {
            path: { org_id: orgId },
            query: { subject, id: subjectId },
          });
          assert.equal(call.deadline, 20 * 60_000);
        }
      });
    }
  }
});

test("terminal receipts and zero timeout need no requests; pending targets need a record", async (t) => {
  const { client, calls } = await fixture(t, () =>
    assert.fail("unexpected request"),
  );
  for (const outcome of ["found", "not_found", "not_established"]) {
    const attempt = receipt("finding", outcome);
    const result = await client.waitForRecheck(orgId, attempt, {
      timeoutMs: 0,
    });
    assert.equal(result.status, "COMPLETED");
    assert.deepEqual(result.recheck, attempt);
    assert.notEqual(result.recheck, attempt);
    assert.notEqual(result.recheck.record, attempt.record);
  }
  const pending = receipt();
  const result = await client.waitForRecheck(orgId, pending, { timeoutMs: 0 });
  assert.equal(result.status, "TIMED_OUT");
  assert.deepEqual(result.recheck, pending);
  for (const attempt of [
    { ...pending, record: null },
    { ...pending, record: undefined },
    { ...pending, record: { kind: "fix_recheck", id: recordId } },
    { ...pending, subject: "evidence" },
    { ...pending, outcome: "unexpected" },
    { ...pending, commit_sha: "short" },
    { ...pending, subject_id: "not-a-uuid" },
    { ...pending, started_at: "not-a-time" },
    { ...pending, reason: 123 },
    null,
  ])
    await assert.rejects(client.waitForRecheck(orgId, attempt), TypeError);
  for (const timeoutMs of [
    -1,
    NaN,
    Infinity,
    0.5,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    await assert.rejects(
      client.waitForRecheck(orgId, pending, { timeoutMs }),
      TypeError,
    );
  }
  await assert.rejects(
    client.waitForRecheck("invalid-org", pending),
    TypeError,
  );
  assert.equal(calls.length, 0);
});

test("receipt identity is snapshotted before I/O and hex identities ignore case", async (t) => {
  const attempt = receipt();
  const original = structuredClone(attempt);
  const final = {
    ...original,
    subject_id: subjectId.toUpperCase(),
    commit_sha: original.commit_sha.toUpperCase(),
    record: { kind: "review", id: recordId.toUpperCase() },
    outcome: "not_found",
  };
  const { client, calls } = await fixture(t, (_request, response) =>
    json(response, { rechecks: [final] }),
  );
  const result = client.waitForRecheck(orgId, attempt);
  attempt.subject_id = orgId;
  attempt.subject = "fix";
  attempt.commit_sha = "b".repeat(40);
  attempt.record.id = orgId;
  attempt.record.kind = "fix_recheck";
  assert.deepEqual((await result).recheck, final);
  assert.equal(
    new URL(calls[0].url, "http://test").searchParams.get("id"),
    subjectId,
  );
});

test("an absent attempt can reappear without following another attempt", async () => {
  const attempt = receipt();
  const final = { ...attempt, outcome: "found" };
  const { wait, timing } = pollingFixture((count) => ({
    rechecks: count === 1 ? [] : [final],
  }));
  const result = await wait(attempt);
  assert.equal(result.status, "COMPLETED");
  assert.deepEqual(result.recheck, final);
  assert.deepEqual(timing.waits, [5000]);
});

test("a full latest-20 window never substitutes another attempt and times out", async () => {
  const attempt = receipt();
  const others = Array.from({ length: 20 }, (_, i) => ({
    ...attempt,
    commit_sha: (i + 1).toString(16).padStart(40, "0"),
    outcome: "not_found",
  }));
  const { wait, calls, timing } = pollingFixture(() => ({ rechecks: others }));
  const result = await wait(attempt, { timeoutMs: 140_000 });
  assert.equal(result.status, "TIMED_OUT");
  assert.deepEqual(result.recheck, attempt);
  assert.match(result.reason, /absent.*outcome is unknown/);
  assert.deepEqual(timing.waits, [5000, 10_000, 20_000, 40_000, 60_000, 5000]);
  assert.equal(calls.length, 6);
});

test("a timeout retains the last matching observation", async () => {
  const attempt = receipt();
  const observed = { ...attempt, reason: "still processing" };
  const { wait } = pollingFixture(() => ({ rechecks: [observed] }));
  const result = await wait(attempt, { timeoutMs: 5000 });
  assert.equal(result.status, "TIMED_OUT");
  assert.deepEqual(result.recheck, observed);
});

test("malformed lists, unknown outcomes and duplicate targets are protocol errors", async (t) => {
  const attempt = receipt();
  let body;
  const { client } = await fixture(t, (_request, response) =>
    json(response, body),
  );
  for (body of [
    null,
    {},
    { rechecks: null },
    { rechecks: [null] },
    { rechecks: [{ ...attempt, outcome: "future_outcome" }] },
    { rechecks: [{ ...attempt, record: { kind: "review", id: "bad-id" } }] },
    { rechecks: [{ ...attempt, reason: {} }] },
    { rechecks: [attempt, { ...attempt, outcome: "found" }] },
  ])
    await assert.rejects(client.waitForRecheck(orgId, attempt), protocol);
});

test("HTTP errors propagate and a retry uses the same overall deadline", async (t) => {
  let status = 403;
  let type = "urn:test:refused";
  const { client, calls } = await fixture(t, (_request, response) => {
    json(response, { type, detail: "refused" }, status, {
      "Retry-After": "1",
    });
  });
  await assert.rejects(
    client.waitForRecheck(orgId, receipt()),
    (error) => error instanceof ProoflineError && error.status === 403,
  );
  assert.equal(calls.length, 1);
  // A server's problem type must not turn an HTTP refusal into a local timeout.
  type = "urn:proofline:sdk:timeout";
  await assert.rejects(
    client.waitForRecheck(orgId, receipt()),
    (error) => error instanceof ProoflineError && error.status === 403,
  );
  assert.equal(calls.length, 2);
  type = "urn:test:refused";
  status = 429;
  const result = await client.waitForRecheck(orgId, receipt(), {
    timeoutMs: 100,
  });
  assert.equal(result.status, "TIMED_OUT");
  assert.equal(calls.length, 3);
});

test("successful retry is handled by the transport", async (t) => {
  const attempt = receipt();
  const final = { ...attempt, outcome: "not_found" };
  const { client, calls } = await fixture(t, (_request, response, count) => {
    if (count === 1)
      json(response, { detail: "busy" }, 503, { "Retry-After": "0" });
    else json(response, { rechecks: [final] });
  });
  const result = await client.waitForRecheck(orgId, attempt);
  assert.equal(result.status, "COMPLETED");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.method, "GET");
    const url = new URL(call.url, "http://test");
    assert.equal(url.pathname, `/v2/orgs/${orgId}/rechecks`);
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      subject: "finding",
      id: subjectId,
    });
    assert.equal(call.authorization, `Bearer ${token}`);
  }
});

test("polling never overlaps delayed reads", async (t) => {
  const attempt = receipt();
  const server = await fixture(t, (_request, response, count) => {
    // Keep each read active long enough to expose an overlapping poll.
    setTimeout(() => {
      json(response, {
        rechecks: [{ ...attempt, outcome: count === 1 ? "pending" : "found" }],
      });
    }, 10);
  });
  const result = await server.client.waitForRecheck(orgId, attempt);
  assert.equal(result.status, "COMPLETED");
  assert.equal(server.calls.length, 2);
  assert.equal(server.activeRequests, 0);
  assert.equal(server.maxActiveRequests, 1);
});

test("the injected clock handles arbitrary remaining wait budgets", async () => {
  const attempt = receipt();
  const { wait, calls, timing } = pollingFixture(() => ({
    rechecks: [attempt],
  }));
  const result = await wait(attempt, { timeoutMs: 4321 });
  assert.equal(result.status, "TIMED_OUT");
  assert.deepEqual(timing.waits, [4321]);
  assert.equal(calls.length, 1);
});

test("the overall deadline aborts stalled requests and partial bodies", async (t) => {
  for (const mode of ["headers", "body"]) {
    await t.test(mode, async (t) => {
      const { client } = await fixture(t, (_request, response) => {
        if (mode === "body") {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.write('{"rechecks":');
        }
      });
      const started = performance.now();
      const result = await client.waitForRecheck(orgId, receipt(), {
        timeoutMs: 80,
      });
      assert.equal(result.status, "TIMED_OUT");
      assert(performance.now() - started < 1000);
    });
  }
});

test("per-request timeouts and network failures remain errors", async (t) => {
  let disconnect = false;
  const { client } = await fixture(
    t,
    (_request, response) => {
      if (disconnect) response.destroy();
    },
    { requestTimeoutMs: 20 },
  );
  const transportError = (error) =>
    error instanceof ProoflineError &&
    error.type === "urn:proofline:sdk:transport";
  await assert.rejects(
    client.waitForRecheck(orgId, receipt(), { timeoutMs: 1000 }),
    transportError,
  );
  disconnect = true;
  await assert.rejects(
    client.waitForRecheck(orgId, receipt(), { timeoutMs: 1000 }),
    transportError,
  );
});

test("a result received after the deadline does not complete the wait", async () => {
  const attempt = receipt();
  const { wait } = pollingFixture((_count, timing) => {
    timing.advance(101);
    return { rechecks: [{ ...attempt, outcome: "found" }] };
  });
  const result = await wait(attempt, { timeoutMs: 100 });
  assert.equal(result.status, "TIMED_OUT");
  assert.equal(result.recheck.outcome, "pending");
});

test("read time and polling delays consume the same virtual deadline", async () => {
  const attempt = receipt();
  const remaining = [];
  const { wait, calls, timing } = pollingFixture((count, timing, deadline) => {
    remaining.push(deadline - timing.now());
    if (count === 2) timing.advance(101);
    return {
      rechecks: [{ ...attempt, outcome: count === 1 ? "pending" : "found" }],
    };
  });
  const result = await wait(attempt, { timeoutMs: 5050 });
  assert.equal(result.status, "TIMED_OUT");
  assert.equal(result.recheck.outcome, "pending");
  assert.deepEqual(timing.waits, [5000]);
  assert.deepEqual(remaining, [5050, 50]);
  assert.deepEqual(
    calls.map((call) => call.deadline),
    [5050, 5050],
  );
});

test("public types accept request receipts and narrow completed results", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sdk-recheck-types-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
  const source = join(root, "consumer.mts");
  await writeFile(
    source,
    `
import type { ProoflineClient, Recheck, RecheckWaitResult, WaitForRecheckOptions } from ${JSON.stringify(entry)};
export async function use(client: ProoflineClient, org: string, finding: string, sha: string) {
  const receipt: Recheck = await client.requestRecheck({ path: { org_id: org } }, { subject: "finding", id: finding, commit_sha: sha });
  const options: WaitForRecheckOptions = { timeoutMs: 1000 };
  const result: RecheckWaitResult = await client.waitForRecheck(org, receipt, options);
  if (result.status === "COMPLETED") {
    const outcome: "found" | "not_found" | "not_established" = result.recheck.outcome;
    return outcome;
  }
  const pending: "pending" = result.recheck.outcome;
  return [result.reason, pending];
}
`,
  );
  execFileSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../node_modules/@typescript/native/bin/tsc", import.meta.url),
      ),
      "--strict",
      "--noEmit",
      "--module",
      "NodeNext",
      "--target",
      "ES2022",
      source,
    ],
    { cwd: root, stdio: "pipe" },
  );
});
