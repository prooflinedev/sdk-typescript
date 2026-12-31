import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { inspect } from "node:util";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const repoId = "00000000-0000-7000-8000-000000000004";
const findingId = "00000000-0000-7000-8000-000000000005";
const token = "plp_agent_session_test_token";
const responseCanary = "private-finding-body-canary";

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

const sessionId = "00000000-0000-7000-8000-000000000006";
const cursorConnection = "00000000-0000-7000-8000-000000000007";
const devinConnection = "00000000-0000-7000-8000-000000000008";
const sessionTarget = {
  repository_id: repoId,
  repository_full_name: "owner/name",
  github_repository_id: 1,
  pull_request_number: 12,
  head_sha: "a".repeat(40),
};

function sessionPrompt(connections) {
  return {
    status: "AVAILABLE",
    target: sessionTarget,
    untrusted_text: `Fix the finding. ${responseCanary}`,
    prompt_digest: "digest-1",
    withheld_values: 2,
    ...(connections === undefined ? {} : { connections }),
  };
}

function agentSession(connectionId) {
  return {
    id: sessionId,
    finding_id: findingId,
    review_id: reviewId,
    connection_id: connectionId,
    vendor: "DEVIN",
    target: sessionTarget,
    attempt: 1,
    status: "REQUESTED",
    done: false,
    requested_by_user_id: orgId,
    created_at: "2026-11-29T12:00:00Z",
    updated_at: "2026-11-29T12:00:00Z",
  };
}

async function sessionServer(
  t,
  prompt,
  start = (response, connectionId) =>
    json(response, 201, agentSession(connectionId)),
) {
  return server(t, (request, response, calls) => {
    if (request.method === "GET")
      return json(
        response,
        200,
        typeof prompt === "function" ? prompt() : prompt,
      );
    return start(response, JSON.parse(calls.at(-1).body).connection_id);
  });
}

const promptPath = `/api/v1/organizations/${orgId}/findings/${findingId}/agent-session-prompt`;
const startPath = `/api/v1/organizations/${orgId}/findings/${findingId}/agent-sessions`;
const findingPath = { path: { org_id: orgId, finding_id: findingId } };

test("an approved agent session starts once with the previewed digest and connection", async (t) => {
  const connections = [
    { id: cursorConnection, vendor: "CURSOR_CLOUD_AGENTS" },
    { id: devinConnection, vendor: "DEVIN" },
  ];
  const { baseUrl, calls } = await sessionServer(t, sessionPrompt(connections));
  const client = new ProoflineClient({ baseUrl, token });
  const previews = [];
  const result = await client.startApprovedAgentSession(findingPath, {
    vendor: "DEVIN",
    approve: (preview) => {
      previews.push(preview);
      return true;
    },
  });
  assert.equal(result.status, "STARTED");
  assert.equal(result.session.id, sessionId);
  assert.deepEqual(previews, [
    {
      untrustedText: `Fix the finding. ${responseCanary}`,
      promptDigest: "digest-1",
      withheldValues: 2,
      target: sessionTarget,
      connection: { id: devinConnection, vendor: "DEVIN" },
    },
  ]);
  assert.equal(result.preview, previews[0]);
  assert.ok(
    Object.isFrozen(previews[0]) && Object.isFrozen(previews[0].target),
  );
  assert.deepEqual(
    calls.map(({ method, url }) => [method, url]),
    [
      ["GET", promptPath],
      ["POST", startPath],
    ],
  );
  assert.deepEqual(JSON.parse(calls[1].body), {
    connection_id: devinConnection,
    prompt_digest: "digest-1",
  });
  assert.equal(calls[1].authorization, `Bearer ${token}`);
});

test("an approved agent session shows the billing account and echoes its credential generation", async (t) => {
  const billed = {
    id: devinConnection,
    vendor: "DEVIN",
    billing_account: "Platform team",
    credential_generation: "00000000-0000-7000-8000-00000000000a",
  };
  const { baseUrl, calls } = await sessionServer(t, sessionPrompt([billed]));
  const client = new ProoflineClient({ baseUrl, token });
  const result = await client.startApprovedAgentSession(findingPath, {
    approve: ({ connection }) => {
      assert.deepEqual(connection, billed);
      return true;
    },
  });
  assert.equal(result.status, "STARTED");
  assert.deepEqual(JSON.parse(calls[1].body), {
    connection_id: devinConnection,
    prompt_digest: "digest-1",
    credential_generation: billed.credential_generation,
  });
});

test("an agent session starts on the previewed finding when the caller's objects change during approval", async (t) => {
  const { baseUrl, calls } = await sessionServer(
    t,
    sessionPrompt([{ id: devinConnection, vendor: "DEVIN" }]),
  );
  const client = new ProoflineClient({ baseUrl, token });
  const parameters = { path: { org_id: orgId, finding_id: findingId } };
  const result = await client.startApprovedAgentSession(parameters, {
    approve: async () => {
      parameters.path.finding_id = reviewId;
      return true;
    },
  });
  assert.equal(result.status, "STARTED");
  assert.deepEqual(
    calls.map(({ method, url }) => [method, url]),
    [
      ["GET", promptPath],
      ["POST", startPath],
    ],
  );
});

test("an agent session starts nothing unless approve returns true", async (t) => {
  const { baseUrl, calls } = await sessionServer(
    t,
    sessionPrompt([{ id: devinConnection, vendor: "DEVIN" }]),
  );
  const client = new ProoflineClient({ baseUrl, token });
  for (const answer of [false, "yes", 1, undefined, Promise.resolve(false)]) {
    const result = await client.startApprovedAgentSession(findingPath, {
      approve: () => answer,
    });
    assert.equal(result.status, "DECLINED");
    assert.equal(result.preview.connection.id, devinConnection);
  }
  await assert.rejects(
    client.startApprovedAgentSession(findingPath, {
      approve: () => {
        throw new Error("reviewer closed the dialog");
      },
    }),
    /reviewer closed the dialog/,
  );
  const mutated = await client.startApprovedAgentSession(findingPath, {
    approve: async (preview) => {
      assert.throws(() => {
        preview.promptDigest = "other";
      }, TypeError);
      return true;
    },
  });
  assert.equal(mutated.status, "STARTED");
  assert.equal(calls.filter((call) => call.method === "POST").length, 1);
  assert.equal(JSON.parse(calls.at(-1).body).prompt_digest, "digest-1");
});

test("an agent session never picks among connections or starts on an unavailable prompt", async (t) => {
  const both = [
    { id: cursorConnection, vendor: "CURSOR_CLOUD_AGENTS" },
    { id: devinConnection, vendor: "DEVIN" },
  ];
  let prompt = sessionPrompt(both);
  const { baseUrl, calls } = await sessionServer(t, () => prompt);
  const client = new ProoflineClient({ baseUrl, token });
  let approvals = 0;
  const approve = () => {
    approvals += 1;
    return true;
  };
  assert.deepEqual(
    await client.startApprovedAgentSession(findingPath, { approve }),
    {
      status: "CONNECTION_REQUIRED",
      connections: both,
    },
  );
  assert.deepEqual(
    await client.startApprovedAgentSession(findingPath, {
      approve,
      connectionId: "00000000-0000-7000-8000-000000000009",
    }),
    {
      status: "NO_CONNECTION",
      reason:
        "connectionId is not a connection that allowlists the target repository",
    },
  );
  assert.deepEqual(
    await client.startApprovedAgentSession(findingPath, {
      approve,
      connectionId: cursorConnection,
      vendor: "DEVIN",
    }),
    { status: "NO_CONNECTION", reason: "no listed connection runs DEVIN" },
  );
  const lettered = "00000000-0000-7000-8000-0000000000ab";
  prompt = sessionPrompt([{ id: lettered, vendor: "CURSOR_CLOUD_AGENTS" }]);
  assert.deepEqual(
    await client.startApprovedAgentSession(findingPath, {
      approve,
      connectionId: lettered.toUpperCase(),
      vendor: "DEVIN",
    }),
    { status: "NO_CONNECTION", reason: "no listed connection runs DEVIN" },
  );
  prompt = sessionPrompt();
  assert.equal(
    (await client.startApprovedAgentSession(findingPath, { approve })).status,
    "NO_CONNECTION",
  );
  prompt = { status: "UNAVAILABLE", reason: "FINDING_RESOLVED" };
  assert.deepEqual(
    await client.startApprovedAgentSession(findingPath, { approve }),
    {
      status: "UNAVAILABLE",
      reason: "FINDING_RESOLVED",
    },
  );
  assert.equal(approvals, 0);
  assert.ok(calls.every((call) => call.method === "GET"));
});

test("an agent session refuses malformed prompts and keeps a start refusal to one attempt", async (t) => {
  let prompt;
  const { baseUrl, calls } = await sessionServer(
    t,
    () => prompt,
    (response) =>
      json(
        response,
        409,
        {
          title: "Conflict",
          detail: "three sessions already ran at this commit",
        },
        { "Content-Type": "application/problem+json" },
      ),
  );
  const client = new ProoflineClient({ baseUrl, token });
  const approve = () => true;
  for (prompt of [
    [],
    { status: "PENDING" },
    { status: "UNAVAILABLE" },
    { ...sessionPrompt([]), prompt_digest: "" },
    { ...sessionPrompt([]), withheld_values: -1 },
    { ...sessionPrompt([]), target: { ...sessionTarget, head_sha: 7 } },
    sessionPrompt([{ id: devinConnection }]),
    sessionPrompt([
      { id: devinConnection, vendor: "DEVIN", billing_account: 7 },
    ]),
    sessionPrompt([
      { id: devinConnection, vendor: "DEVIN", credential_generation: "" },
    ]),
    sessionPrompt([
      { id: devinConnection, vendor: "DEVIN" },
      { id: devinConnection, vendor: "DEVIN" },
    ]),
    sessionPrompt([
      { id: "00000000-0000-7000-8000-0000000000ab", vendor: "DEVIN" },
      { id: "00000000-0000-7000-8000-0000000000AB", vendor: "DEVIN" },
    ]),
  ]) {
    const error = await client
      .startApprovedAgentSession(findingPath, { approve })
      .catch((caught) => caught);
    assert.ok(error instanceof ProoflineError, inspect(prompt));
    assert.equal(error.type, "urn:proofline:sdk:invalid-response");
    assert.doesNotMatch(String(error.detail), new RegExp(responseCanary));
  }
  assert.ok(calls.every((call) => call.method === "GET"));
  prompt = sessionPrompt([{ id: devinConnection, vendor: "DEVIN" }]);
  const refused = await client
    .startApprovedAgentSession(findingPath, { approve })
    .catch((caught) => caught);
  assert.ok(refused instanceof ProoflineError);
  assert.equal(refused.status, 409);
  assert.equal(refused.detail, "three sessions already ran at this commit");
  assert.equal(calls.filter((call) => call.method === "POST").length, 1);
  await assert.rejects(
    client.startApprovedAgentSession(findingPath, { approve: "yes" }),
    TypeError,
  );
});
