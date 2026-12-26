import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { ProoflineClient } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const findingId = "00000000-0000-7000-8000-000000000005";
const token = "plp_customer_canary_3331";
const answer = {
  content: [{ type: "text", text: "ok" }],
  structuredContent: { ok: true },
};

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

/** Answer the MCP handshake and record each tool call the client actually sends. */
async function server(t) {
  const calls = [];
  const http = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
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
    calls.push(body.params);
    return json(response, 200, { jsonrpc: "2.0", id: 2, result: answer });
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

test("knowledge helpers refuse invalid arguments before any request", async (t) => {
  const { baseUrl, calls } = await server(t);
  const client = new ProoflineClient({ baseUrl, token });
  const invalid = (promise, field) =>
    assert.rejects(
      promise,
      (error) => error instanceof TypeError && error.message.includes(field),
    );

  // A valid call is sent unchanged, so the refusals below are the checks and not
  // the client failing every call.
  assert.deepEqual(
    await client.knowledge.askCodebase({
      repository: "group/subgroup/project",
      question: "How?",
      commit: "A".repeat(40),
    }),
    answer,
  );
  assert.deepEqual(
    await client.knowledge.getArchitectureDocument(reviewId.toUpperCase()),
    answer,
  );
  assert.equal(calls.length, 2);

  for (const repository of [
    null,
    "",
    "project",
    "/project",
    "group/",
    "group//project",
    "group/./project",
    "group/../project",
    "../project",
    "group/a b",
    "group/é",
    "group/project\n",
    `a/${"b".repeat(1023)}`,
  ])
    await invalid(
      client.knowledge.askCodebase({ repository, question: "How?" }),
      "repository",
    );
  for (const question of [
    null,
    7,
    "",
    "   ",
    "q".repeat(4001),
    "\uD800",
    "How?".repeat(1001),
  ])
    await invalid(
      client.knowledge.askCodebase({ repository: "owner/name", question }),
      "question",
    );
  for (const commit of [
    null,
    7,
    "main",
    "a".repeat(39),
    "a".repeat(41),
    "g".repeat(40),
    `${"a".repeat(40)}0`,
  ])
    await invalid(
      client.knowledge.askCodebase({
        repository: "owner/name",
        question: "How?",
        commit,
      }),
      "commit",
    );

  // The tool counts characters, so 4,000 code points are accepted. Astral
  // characters count once each, but 4,000 of them exceed the 8 KiB request bound.
  assert.deepEqual(
    await client.knowledge.askCodebase({
      repository: "owner/name",
      question: "q".repeat(4000),
    }),
    answer,
  );
  await invalid(
    client.knowledge.askCodebase({
      repository: "owner/name",
      question: "\u{1F600}".repeat(4000),
    }),
    "8192",
  );

  const badIds = [
    null,
    "",
    7,
    "environment-id",
    "review-id",
    `0-${"0".repeat(31)}`,
    [reviewId],
  ];
  for (const id of badIds) {
    await invalid(
      client.knowledge.getArchitectureDocument(id),
      "environmentId",
    );
    await invalid(client.knowledge.getWalkthrough(id), "reviewId");
  }

  // A per-call organization is checked the same way, whichever helper carries it.
  for (const organization_id of [null, "", 7, "org-id", `${orgId}0`]) {
    await invalid(
      client.knowledge.getArchitectureDocument(reviewId, { organization_id }),
      "organization_id",
    );
    await invalid(
      client.knowledge.askCodebase({
        repository: "owner/name",
        question: "How?",
        organization_id,
      }),
      "organization_id",
    );
    await invalid(
      client.fixes.getFixContext(findingId, { organization_id }),
      "organization_id",
    );
    await invalid(
      client.fixes.listOpenFindings("owner/name", 1, { organization_id }),
      "organization_id",
    );
    await invalid(
      client.fixes.getReverification(reviewId, { organization_id }),
      "organization_id",
    );
  }

  // Every refusal was local: the server saw the two valid calls and nothing else.
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["ask_codebase", "get_architecture_document", "ask_codebase"],
  );
  // The error names the argument without echoing its value.
  await assert.rejects(
    client.knowledge.getArchitectureDocument("secret-looking-environment"),
    (error) =>
      error instanceof TypeError &&
      error.message.includes("environmentId") &&
      !error.message.includes("secret-looking-environment"),
  );
  assert.equal(calls.length, 3);
});
