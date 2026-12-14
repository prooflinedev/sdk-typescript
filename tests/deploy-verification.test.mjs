import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const repoId = "00000000-0000-7000-8000-000000000004";
const envStaging = "00000000-0000-7000-8000-000000000011";
const envProd = "00000000-0000-7000-8000-000000000012";
const commitSha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const token = "plp_deploy_verify_test_token";

async function server(t, handler) {
  const calls = [];
  const http = createServer(async (request, response) => {
    for await (const _chunk of request) {
      // drain
    }
    calls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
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

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function makeCheckpoint(checkpoint, result = null, gaps = []) {
  return {
    checkpoint,
    due_at: "2026-12-14T13:00:00Z",
    result,
    gaps,
  };
}

function makeDeploy(overrides = {}) {
  return {
    environment_id: envProd,
    github_environment: "production",
    deployment_task: "deploy",
    github_deployment_ids: [401],
    deploy_url: "https://proofline.sh/orgs/acme/deploys/401",
    state: "NOT_YET_DUE",
    regressed: false,
    rolled_back: false,
    verification_ended: false,
    gaps: [],
    checkpoints: [
      makeCheckpoint("LANDING", "HEALTHY"),
      makeCheckpoint("MINUTES_20", null),
      makeCheckpoint("HOUR_1", null),
      makeCheckpoint("DAY_1", null),
    ],
    ...overrides,
  };
}

test("waitForDeployVerification refuses invalid arguments locally before making any HTTP call", async (t) => {
  const fixture = await server(t, (_req, res) =>
    json(res, 200, { recorded: false, deploys: [] }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });

  await assert.rejects(
    () => client.waitForDeployVerification("", repoId, commitSha),
    TypeError,
  );
  await assert.rejects(
    () => client.waitForDeployVerification(orgId, "bad id", commitSha),
    TypeError,
  );
  await assert.rejects(
    () => client.waitForDeployVerification(orgId, repoId, "main"),
    TypeError,
  );
  await assert.rejects(
    () =>
      client.waitForDeployVerification(orgId, repoId, commitSha.toUpperCase()),
    TypeError,
  );
  await assert.rejects(
    () =>
      client.waitForDeployVerification(orgId, repoId, commitSha, {
        timeoutMs: -1,
      }),
    TypeError,
  );
  await assert.rejects(
    () =>
      client.waitForDeployVerification(orgId, repoId, commitSha, {
        githubDeploymentId: 0,
      }),
    TypeError,
  );
  await assert.rejects(
    () =>
      client.waitForDeployVerification(orgId, repoId, commitSha, {
        // @ts-expect-error runtime validation check
        untilCheckpoint: "WEEK_1",
      }),
    TypeError,
  );
  assert.equal(fixture.calls.length, 0);
});

test("waitForDeployVerification resolves VERIFIED once checkpoints through untilCheckpoint are healthy without gaps", async (t) => {
  let step = 0;
  const fixture = await server(t, (_req, res) => {
    step += 1;
    if (step === 1) {
      return json(res, 200, { recorded: false, deploys: [] });
    }
    return json(res, 200, {
      recorded: true,
      deploys: [
        makeDeploy({
          environment_id: envStaging,
          github_environment: "staging",
          github_deployment_ids: [300],
        }),
        makeDeploy({
          environment_id: envProd,
          github_environment: "production",
          github_deployment_ids: [401],
          checkpoints: [
            makeCheckpoint("LANDING", "HEALTHY"),
            makeCheckpoint("MINUTES_20", "HEALTHY"),
            makeCheckpoint("HOUR_1", null),
            makeCheckpoint("DAY_1", null),
          ],
        }),
      ],
    });
  });

  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const outcome = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
    {
      githubEnvironment: "production",
      untilCheckpoint: "MINUTES_20",
      timeoutMs: 12_000,
    },
  );

  assert.equal(outcome.status, "VERIFIED");
  assert.equal(outcome.deployUrl, "https://proofline.sh/orgs/acme/deploys/401");
  assert.deepEqual(outcome.completedCheckpoints, ["LANDING", "MINUTES_20"]);
  assert.deepEqual(outcome.gaps, []);
  assert.equal(outcome.rolledBack, false);
  assert.equal(outcome.reason, null);
  assert.equal(fixture.calls.length, 2);
});

test("waitForDeployVerification exits immediately with REGRESSED when an early checkpoint regresses", async (t) => {
  const fixture = await server(t, (_req, res) =>
    json(res, 200, {
      recorded: true,
      deploys: [
        makeDeploy({
          regressed: true,
          rolled_back: true,
          checkpoints: [
            makeCheckpoint("LANDING", "REGRESSED", [
              "BASELINE_HELD_REGRESSION",
            ]),
            makeCheckpoint("MINUTES_20", null),
            makeCheckpoint("HOUR_1", null),
            makeCheckpoint("DAY_1", null),
          ],
        }),
      ],
    }),
  );

  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const outcome = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
    {
      untilCheckpoint: "HOUR_1",
      timeoutMs: 10_000,
    },
  );

  assert.equal(outcome.status, "REGRESSED");
  assert.equal(outcome.rolledBack, true);
  assert.deepEqual(outcome.gaps, ["BASELINE_HELD_REGRESSION"]);
  assert.equal(fixture.calls.length, 1);
});

test("waitForDeployVerification selects the newest matching deploy when a commit is redeployed", async (t) => {
  const fixture = await server(t, (_req, res) =>
    json(res, 200, {
      recorded: true,
      deploys: [
        makeDeploy({
          github_deployment_ids: [101],
          deploy_url: "https://proofline.sh/orgs/acme/deploys/101",
          state: "SUPERSEDED",
          checkpoints: [
            makeCheckpoint("LANDING", "SUPERSEDED"),
            makeCheckpoint("MINUTES_20", null),
            makeCheckpoint("HOUR_1", null),
            makeCheckpoint("DAY_1", null),
          ],
        }),
        makeDeploy({
          github_deployment_ids: [102],
          deploy_url: "https://proofline.sh/orgs/acme/deploys/102",
          checkpoints: [
            makeCheckpoint("LANDING", "HEALTHY"),
            makeCheckpoint("MINUTES_20", null),
            makeCheckpoint("HOUR_1", null),
            makeCheckpoint("DAY_1", null),
          ],
        }),
      ],
    }),
  );

  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const latest = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
    {
      githubEnvironment: "production",
      untilCheckpoint: "LANDING",
    },
  );
  assert.equal(latest.status, "VERIFIED");
  assert.equal(latest.deployUrl, "https://proofline.sh/orgs/acme/deploys/102");

  const pinned = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
    {
      githubDeploymentId: 101,
      untilCheckpoint: "LANDING",
    },
  );
  assert.equal(pinned.status, "SUPERSEDED");
  assert.equal(pinned.deployUrl, "https://proofline.sh/orgs/acme/deploys/101");
});

test("waitForDeployVerification never reports VERIFIED when a healthy checkpoint carries verification gaps", async (t) => {
  const fixture = await server(t, (_req, res) =>
    json(res, 200, {
      recorded: true,
      deploys: [
        makeDeploy({
          gaps: ["BELOW_TRAFFIC_FLOOR"],
          checkpoints: [
            makeCheckpoint("LANDING", "HEALTHY", ["BELOW_TRAFFIC_FLOOR"]),
            makeCheckpoint("MINUTES_20", null),
            makeCheckpoint("HOUR_1", null),
            makeCheckpoint("DAY_1", null),
          ],
        }),
      ],
    }),
  );

  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const outcome = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
    {
      untilCheckpoint: "LANDING",
    },
  );

  assert.equal(outcome.status, "INCOMPLETE");
  assert.deepEqual(outcome.gaps, ["BELOW_TRAFFIC_FLOOR"]);
});

test("waitForDeployVerification handles verification_ended for UNVERIFIED and partial runs, and rejects malformed envelopes", async (t) => {
  let mode = "unverified";
  const fixture = await server(t, (_req, res) => {
    if (mode === "unverified") {
      return json(res, 200, {
        recorded: true,
        deploys: [
          makeDeploy({
            state: "UNVERIFIED",
            verification_ended: true,
            checkpoints: [],
          }),
        ],
      });
    }
    if (mode === "malformed") {
      return json(res, 200, {
        recorded: false,
        deploys: [makeDeploy()],
      });
    }
    return json(res, 200, { recorded: false, deploys: [] });
  });

  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const unverified = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
  );
  assert.equal(unverified.status, "UNVERIFIED");

  mode = "malformed";
  await assert.rejects(
    () => client.waitForDeployVerification(orgId, repoId, commitSha),
    (err) =>
      err instanceof ProoflineError &&
      err.type === "urn:proofline:sdk:invalid-response",
  );

  mode = "empty";
  const timedOut = await client.waitForDeployVerification(
    orgId,
    repoId,
    commitSha,
    {
      timeoutMs: 30,
    },
  );
  assert.equal(timedOut.status, "TIMED_OUT");
  assert.equal(timedOut.deploy, null);
});
