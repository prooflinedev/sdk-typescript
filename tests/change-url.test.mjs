import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const org = "00000000-0000-7000-8000-000000000001";
const repo = "00000000-0000-7000-8000-000000000004";
const reply = {
  review_id: "00000000-0000-7000-8000-000000000002",
  run_number: 1,
  existing: false,
  automatic_reviews_paused: false,
};

async function fixture(t, resolution = { repository_id: repo }, status = 200) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({
      url: new URL(req.url, "http://local"),
      method: req.method,
      body: Buffer.concat(chunks).toString(),
    });
    const isRead = req.method === "GET";
    res.writeHead(isRead ? status : 200, {
      "Content-Type": isRead && status !== 200 ? "application/problem+json" : "application/json",
    });
    res.end(JSON.stringify(isRead ? resolution : reply));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return {
    calls,
    client: new ProoflineClient({
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      token: "plp_test",
    }),
  };
}

test("requests GitHub and self-hosted GitLab review URLs via the selected organization", async (t) => {
  const { calls, client } = await fixture(t);
  for (const [url, provider, host, fullName, number] of [
    ["https://github.com/acme/payments/pull/42?foo=bar#discussion", "github", "github.com", "acme/payments", 42],
    ["https://git.example.net:8443/group/subgroup/platform/-/merge_requests/7", "gitlab", "git.example.net:8443", "group/subgroup/platform", 7],
  ]) {
    assert.deepEqual(await client.requestReviewFromUrl(org, url), reply);
    const [lookup, request] = calls.splice(0);
    assert.equal(lookup.method, "GET");
    assert.equal(lookup.url.pathname, `/api/v1/organizations/${org}/repositories/source`);
    assert.deepEqual(Object.fromEntries(lookup.url.searchParams), {
      provider, host, full_name: fullName,
    });
    assert.equal(request.method, "POST");
    assert.equal(request.url.pathname, `/api/v1/organizations/${org}/repositories/${repo}/pull-requests/${number}/review`);
  }
});

test("rejects invalid or ambiguous links before contacting the API", async (t) => {
  const { calls, client } = await fixture(t);
  for (const url of [
    "http://github.com/acme/repo/pull/1",
    "https://someone@github.com/acme/repo/pull/1",
    "https://github.com/acme/repo/pull/0",
    "https://github.com/acme/repo/pull/9007199254740992",
    "https://github.com/acme/repo/pull/1/files",
    "https://github.com/acme/../repo/pull/1",
    "https://gitlab.com/group/foo%2Fbar/-/merge_requests/1",
    "https://github.com/acme/repo/issues/1",
  ]) await assert.rejects(client.requestReviewFromUrl(org, url), TypeError);
  assert.equal(calls.length, 0);
});

test("does not request a review when source resolution is refused or malformed", async (t) => {
  const refused = await fixture(t, { title: "not found", status: 404 }, 404);
  const malformed = await fixture(t, { repository_id: "invalid" });
  const url = "https://github.com/acme/repo/pull/1";
  await assert.rejects(refused.client.requestReviewFromUrl(org, url), (error) =>
    error instanceof ProoflineError && error.status === 404);
  await assert.rejects(malformed.client.requestReviewFromUrl(org, url), (error) =>
    error instanceof ProoflineError && error.type === "urn:proofline:sdk:invalid-response");
  assert.equal(refused.calls.length, 1);
  assert.equal(malformed.calls.length, 1);
});
