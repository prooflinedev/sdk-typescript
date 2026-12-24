import assert from "node:assert/strict";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const questionId = "00000000-0000-7000-8000-000000000006";
const commit = "a".repeat(40);
const parameters = { path: { org_id: orgId } };
const body = { repository: "group/sub/project", question: "Where is auth?" };
const answer = {
  body_markdown: { untrusted_text: "In auth.ts" },
  citations: [],
  concept_citations: [],
  verification: "VERIFIED",
  removed_claims: 0,
};

function question(status, extra = {}) {
  return {
    question_id: questionId,
    repository_id: "00000000-0000-7000-8000-000000000004",
    commit_sha: commit,
    status,
    answer: status === "ANSWERED" ? answer : null,
    created_at: "2026-12-10T12:00:00Z",
    ...extra,
  };
}

// Runs the client on virtual clocks. Each reply is a body, a Response or an
// Error, and the server clock starts at `serverTime`.
function harness(t, replies, options = {}) {
  const serverStart = Date.parse(options.serverTime ?? "2026-12-10T12:00:20Z");
  const state = { now: 0, requests: [], sleeps: [] };
  t.mock.method(performance, "now", () => state.now);
  t.mock.method(Date, "now", () => options.localTime ?? serverStart);
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    state.sleeps.push(delay);
    state.now += delay;
    queueMicrotask(callback);
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    state.requests.push({ url: String(url), ...init, at: state.now });
    options.onRequest?.(state);
    const reply = replies[Math.min(state.requests.length, replies.length) - 1];
    if (reply instanceof Error) throw reply;
    if (reply instanceof Response) return reply;
    const headers = { "Content-Type": "application/json" };
    if (options.dateHeader !== false)
      headers.Date = new Date(serverStart + state.now).toUTCString();
    return new Response(JSON.stringify(reply), { headers });
  });
  const client = new ProoflineClient({
    baseUrl: "https://proofline.example",
    token: "plp_question_canary",
  });
  return { client, state };
}

test("askCodebaseAndWait repeats the identical question once a minute", async (t) => {
  const { client, state } = harness(t, [
    question("PENDING"),
    question("RUNNING"),
    question("ANSWERED"),
  ]);
  const input = { ...body };
  const pending = client.askCodebaseAndWait(parameters, input);
  input.question = "changed while waiting";
  const outcome = await pending;
  assert.equal(outcome.status, "ANSWERED");
  assert.equal(outcome.reason, null);
  assert.deepEqual(outcome.question, question("ANSWERED"));
  assert.deepEqual(state.sleeps, [60_000, 60_000]);
  assert.equal(state.requests.length, 3);
  for (const request of state.requests) {
    assert.equal(request.method, "POST");
    assert.equal(
      request.url,
      `https://proofline.example/v2/orgs/${orgId}/codebase-questions`,
    );
    assert.deepEqual(JSON.parse(request.body), body);
  }
});

test("askCodebaseAndWait returns an ended question without repeating it", async (t) => {
  for (const [reply, status, reason] of [
    [question("ANSWERED"), "ANSWERED", null],
    [
      question("INCOMPLETE", { incomplete_reason: "CREDITS_EXHAUSTED" }),
      "INCOMPLETE",
      "CREDITS_EXHAUSTED",
    ],
    [question("FAILED"), "FAILED", "The question ended without an answer."],
  ]) {
    await t.test(status, async (t) => {
      const { client, state } = harness(t, [reply]);
      const outcome = await client.askCodebaseAndWait(parameters, body);
      assert.deepEqual(outcome, { status, question: reply, reason });
      assert.equal(state.requests.length, 1);
    });
  }
});

test("askCodebaseAndWait reports an environment question", async (t) => {
  const { client, state } = harness(t, [
    { environment_question: true, detail: "Ask about the environment." },
  ]);
  assert.deepEqual(await client.askCodebaseAndWait(parameters, body), {
    status: "ENVIRONMENT_QUESTION",
    question: null,
    reason: "Ask about the environment.",
  });
  assert.equal(state.requests.length, 1);
});

test("askCodebaseAndWait makes its last repeat before the server's day ends", async (t) => {
  const { client, state } = harness(t, [question("RUNNING")], {
    serverTime: "2026-12-10T23:58:00Z",
    // This machine believes it is still the morning.
    localTime: Date.parse("2026-12-10T06:00:00Z"),
  });
  const outcome = await client.askCodebaseAndWait(parameters, body);
  assert.equal(outcome.status, "DAY_ENDED");
  assert.equal(outcome.question.question_id, questionId);
  assert.match(outcome.reason, /00:00 UTC/);
  // Midnight is 120 s away, less the 30 s margin.
  assert.deepEqual(
    state.requests.map(({ at }) => at),
    [0, 60_000, 90_000],
  );
});

test("askCodebaseAndWait never repeats a question whose day is already over", async (t) => {
  const { client, state } = harness(
    t,
    [question("PENDING", { created_at: "2026-12-10T23:59:59Z" })],
    { serverTime: "2026-12-11T00:00:15Z" },
  );
  const outcome = await client.askCodebaseAndWait(parameters, body);
  assert.equal(outcome.status, "DAY_ENDED");
  assert.equal(state.requests.length, 1);
});

test("askCodebaseAndWait uses the local clock without a Date header", async (t) => {
  const { client, state } = harness(t, [question("PENDING")], {
    dateHeader: false,
    localTime: Date.parse("2026-12-10T23:59:45Z"),
  });
  const outcome = await client.askCodebaseAndWait(parameters, body);
  assert.equal(outcome.status, "DAY_ENDED");
  assert.equal(state.requests.length, 1);
});

test("askCodebaseAndWait keeps the last question at its timeout", async (t) => {
  const { client, state } = harness(t, [question("RUNNING")]);
  const outcome = await client.askCodebaseAndWait(parameters, body, {
    timeoutMs: 90_000,
  });
  assert.equal(outcome.status, "TIMED_OUT");
  assert.deepEqual(outcome.question, question("RUNNING"));
  assert.match(outcome.reason, /90000 ms.*RUNNING/);
  assert.equal(state.requests.length, 2);
  assert.equal(state.now, 90_000);
});

test("askCodebaseAndWait says whether a question may exist after a timeout", async (t) => {
  const { client, state } = harness(t, [new Error("socket closed")], {
    onRequest: (state) => {
      state.now += 10;
    },
  });
  const none = await client.askCodebaseAndWait(parameters, body, {
    timeoutMs: 0,
  });
  assert.equal(none.status, "TIMED_OUT");
  assert.match(none.reason, /asked no question/);
  assert.equal(state.requests.length, 0);
  const lost = await client.askCodebaseAndWait(parameters, body, {
    timeoutMs: 10,
  });
  assert.equal(lost.status, "TIMED_OUT");
  assert.equal(lost.question, null);
  assert.match(lost.reason, /may have recorded one/);
});

test("askCodebaseAndWait refuses an answer to another question or commit", async (t) => {
  for (const change of [
    { question_id: "00000000-0000-7000-8000-000000000007" },
    { commit_sha: "b".repeat(40) },
  ]) {
    await t.test(Object.keys(change)[0], async (t) => {
      const { client } = harness(t, [
        question("PENDING"),
        question("ANSWERED", change),
      ]);
      await assert.rejects(
        client.askCodebaseAndWait(parameters, body),
        (error) =>
          error instanceof ProoflineError &&
          error.type === "urn:proofline:sdk:invalid-response",
      );
    });
  }
});

test("askCodebaseAndWait rejects malformed questions", async (t) => {
  for (const reply of [
    null,
    question("UNKNOWN"),
    question("ANSWERED", { answer: null }),
    question("PENDING", { created_at: "yesterday" }),
  ]) {
    await t.test(JSON.stringify(reply)?.slice(-40), async (t) => {
      const { client, state } = harness(t, [reply]);
      await assert.rejects(client.askCodebaseAndWait(parameters, body), {
        type: "urn:proofline:sdk:invalid-response",
      });
      assert.equal(state.requests.length, 1);
    });
  }
});

test("askCodebaseAndWait surfaces refusals without asking again", async (t) => {
  const { client, state } = harness(t, [
    new Response(
      JSON.stringify({ type: "about:blank", title: "Limited", detail: "slow" }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/problem+json",
          "Retry-After": "0",
        },
      },
    ),
  ]);
  await assert.rejects(client.askCodebaseAndWait(parameters, body), {
    status: 429,
  });
  assert.equal(state.requests.length, 1);
});

test("askCodebaseAndWait checks its arguments before any request", async (t) => {
  const { client, state } = harness(t, [question("ANSWERED")]);
  await assert.rejects(
    client.askCodebaseAndWait({ path: { org_id: "acme" } }, body),
    TypeError,
  );
  for (const timeoutMs of [-1, Number.NaN, Number.POSITIVE_INFINITY])
    await assert.rejects(
      client.askCodebaseAndWait(parameters, body, { timeoutMs }),
      TypeError,
    );
  assert.equal(state.requests.length, 0);
});
