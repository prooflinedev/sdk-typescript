import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const token = "plp_service_account_test_token";

const acctA = "00000000-0000-7000-8000-000000000010";
const acctB = "00000000-0000-7000-8000-000000000020";
const acctC = "00000000-0000-7000-8000-000000000030";
const acctD = "00000000-0000-7000-8000-000000000040";

const repo1 = "00000000-0000-7000-8000-000000000101";
const repo2 = "00000000-0000-7000-8000-000000000102";
const repo3 = "00000000-0000-7000-8000-000000000103";

function key(suffix, extra = {}) {
  return {
    id: `00000000-0000-7000-8000-00000000100${suffix}`,
    created_at: "2026-10-01T00:00:00Z",
    expires_at: "2027-10-01T00:00:00Z",
    last_used_at: null,
    revoked_at: null,
    ...extra,
  };
}

function grant(suffix, repositoryId, access = "READ") {
  return {
    id: `00000000-0000-7000-8000-00000000200${suffix}`,
    repository_id: repositoryId,
    access,
  };
}

function account(id, name, keys = [], repositoryGrants = [], enabled = true) {
  return {
    id,
    name,
    enabled,
    keys,
    repository_grants: repositoryGrants,
  };
}

async function server(t, handler) {
  const calls = [];
  const http = createServer((request, response) => {
    calls.push({
      method: request.method,
      url: request.url,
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

test("iterServiceAccounts yields single-page and empty inventories cleanly", async (t) => {
  await t.test("empty page", async (t) => {
    const fixture = await server(t, (_req, res) =>
      json(res, 200, { items: [], next_cursor: null }),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    const received = [];
    for await (const item of client.iterServiceAccounts({
      path: { org_id: orgId },
    })) {
      received.push(item);
    }
    assert.deepEqual(received, []);
    assert.equal(fixture.calls.length, 1);
    assert.equal(fixture.calls[0].url, `/v2/orgs/${orgId}/service-accounts`);
  });

  await t.test("single page with omitted next_cursor", async (t) => {
    const fixture = await server(t, (_req, res) =>
      json(res, 200, {
        items: [
          account(acctA, "ci-bot", [key(1)], [grant(1, repo1, "READ")]),
          account(acctB, "deploy-bot", [key(2)], [grant(2, repo2, "WRITE")]),
        ],
      }),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    const received = [];
    for await (const item of client.iterServiceAccounts({
      path: { org_id: orgId },
      query: { limit: 50 },
    })) {
      received.push(item);
    }
    assert.equal(received.length, 2);
    assert.equal(received[0].id, acctA);
    assert.equal(received[1].id, acctB);
    assert.equal(
      fixture.calls[0].url,
      `/v2/orgs/${orgId}/service-accounts?limit=50`,
    );
  });
});

test("iterServiceAccounts merges a single account spanning three pages", async (t) => {
  const pages = [
    {
      items: [account(acctA, "enterprise-ci", [key(1)], [grant(1, repo1)])],
      next_cursor: "cursor-page-2",
    },
    {
      items: [
        account(
          acctA.toUpperCase(),
          "enterprise-ci",
          [key(2)],
          [grant(2, repo2, "WRITE")],
        ),
      ],
      next_cursor: "cursor-page-3",
    },
    {
      items: [account(acctA, "enterprise-ci", [key(3)], [grant(3, repo3)])],
      next_cursor: null,
    },
  ];
  const fixture = await server(t, (_req, res, calls) =>
    json(res, 200, pages[calls.length - 1]),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const received = [];
  for await (const item of client.iterServiceAccounts({
    path: { org_id: orgId },
  })) {
    received.push(item);
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].id, acctA);
  assert.deepEqual(
    received[0].keys.map((k) => k.id),
    [key(1).id, key(2).id, key(3).id],
  );
  assert.deepEqual(
    received[0].repository_grants.map((g) => g.id),
    [grant(1, repo1).id, grant(2, repo2).id, grant(3, repo3).id],
  );
  assert.equal(fixture.calls.length, 3);
  assert.equal(
    fixture.calls[1].url,
    `/v2/orgs/${orgId}/service-accounts?cursor=cursor-page-2`,
  );
  assert.equal(
    fixture.calls[2].url,
    `/v2/orgs/${orgId}/service-accounts?cursor=cursor-page-3`,
  );
});

test("iterServiceAccounts streams completed accounts before fetching later pages and merges boundary splits", async (t) => {
  const pages = [
    {
      items: [
        account(acctA, "alpha", [key(1)], [grant(1, repo1)]),
        account(acctB, "beta", [key(2)], []),
      ],
      next_cursor: "c2",
    },
    {
      items: [
        account(acctB, "beta", [key(3)], [grant(2, repo2, "WRITE")]),
        account(acctC, "gamma", [], [grant(3, repo3)]),
      ],
      next_cursor: "c3",
    },
    {
      items: [
        account(acctC, "gamma", [key(4)], []),
        account(acctD, "delta", [key(5)], []),
      ],
      next_cursor: null,
    },
  ];
  const fixture = await server(t, (_req, res, calls) =>
    json(res, 200, pages[calls.length - 1]),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const iterator = client.iterServiceAccounts({ path: { org_id: orgId } });

  // Account A completes on page 1 because Account B starts on page 1.
  const first = await iterator.next();
  assert.equal(first.done, false);
  assert.equal(first.value.id, acctA);
  assert.equal(fixture.calls.length, 1);

  // Account B completes once page 2 merges its tail and starts Account C.
  const second = await iterator.next();
  assert.equal(second.done, false);
  assert.equal(second.value.id, acctB);
  assert.equal(second.value.keys.length, 2);
  assert.equal(second.value.repository_grants.length, 1);
  assert.equal(fixture.calls.length, 2);

  // Accounts C and D complete on page 3.
  const third = await iterator.next();
  assert.equal(third.done, false);
  assert.equal(third.value.id, acctC);
  assert.equal(third.value.keys.length, 1);
  assert.equal(third.value.repository_grants.length, 1);
  assert.equal(fixture.calls.length, 3);

  const fourth = await iterator.next();
  assert.equal(fourth.done, false);
  assert.equal(fourth.value.id, acctD);

  const end = await iterator.next();
  assert.equal(end.done, true);
});

test("iterServiceAccounts preserves buffered account across an empty intermediate page", async (t) => {
  const pages = [
    { items: [account(acctA, "alpha", [key(1)], [])], next_cursor: "c2" },
    { items: [], next_cursor: "c3" },
    {
      items: [account(acctA, "alpha", [key(2)], [grant(1, repo1)])],
      next_cursor: null,
    },
  ];
  const fixture = await server(t, (_req, res, calls) =>
    json(res, 200, pages[calls.length - 1]),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const received = [];
  for await (const item of client.iterServiceAccounts({
    path: { org_id: orgId },
  })) {
    received.push(item);
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].keys.length, 2);
  assert.equal(received[0].repository_grants.length, 1);
});

test("iterServiceAccounts snapshots caller parameters against mid-iteration mutation", async (t) => {
  const pages = [
    {
      items: [account(acctA, "alpha", [key(1)]), account(acctB, "beta", [])],
      next_cursor: "c2",
    },
    {
      items: [account(acctB, "beta", [key(2)])],
      next_cursor: null,
    },
  ];
  const fixture = await server(t, (_req, res, calls) =>
    json(res, 200, pages[calls.length - 1]),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const parameters = {
    path: { org_id: orgId },
    query: { limit: 25 },
  };
  const received = [];
  for await (const item of client.iterServiceAccounts(parameters)) {
    received.push(item);
    parameters.path.org_id = "00000000-0000-7000-8000-000000009999";
    parameters.query.limit = 1;
    parameters.query.cursor = "mutated-cursor";
  }
  assert.equal(received.length, 2);
  assert.equal(
    fixture.calls[0].url,
    `/v2/orgs/${orgId}/service-accounts?limit=25`,
  );
  assert.equal(
    fixture.calls[1].url,
    `/v2/orgs/${orgId}/service-accounts?cursor=c2&limit=25`,
  );
});

test("iterServiceAccounts enforces maxPages without yielding an incomplete boundary account", async (t) => {
  const fixture = await server(t, (_req, res) =>
    json(res, 200, {
      items: [
        account(acctA, "alpha", [key(1)]),
        account(acctB, "beta-partial", [key(2)]),
      ],
      next_cursor: "c2",
    }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const received = [];
  await assert.rejects(
    async () => {
      for await (const item of client.iterServiceAccounts(
        { path: { org_id: orgId } },
        { maxPages: 1 },
      )) {
        received.push(item);
      }
    },
    (error) => {
      assert(error instanceof ProoflineError);
      assert.equal(error.status, 0);
      assert.equal(error.type, "urn:proofline:sdk:pagination-limit");
      assert.match(error.detail, /maxPages=1/);
      return true;
    },
  );
  assert.deepEqual(
    received.map((a) => a.id),
    [acctA],
  );
  assert.equal(fixture.calls.length, 1);
});

test("iterServiceAccounts enforces maxItems cleanly across exact counts, overflow, and early break", async (t) => {
  await t.test(
    "exact match spanning multiple pages does not throw",
    async (t) => {
      const pages = [
        { items: [account(acctA, "alpha", [key(1)])], next_cursor: "c2" },
        { items: [account(acctA, "alpha", [key(2)])], next_cursor: null },
      ];
      const fixture = await server(t, (_req, res, calls) =>
        json(res, 200, pages[calls.length - 1]),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      const received = [];
      for await (const item of client.iterServiceAccounts(
        { path: { org_id: orgId } },
        { maxItems: 1 },
      )) {
        received.push(item);
      }
      assert.equal(received.length, 1);
      assert.equal(received[0].keys.length, 2);
    },
  );

  await t.test(
    "overflow throws pagination-limit without an extra request",
    async (t) => {
      const fixture = await server(t, (_req, res) =>
        json(res, 200, {
          items: [account(acctA, "alpha"), account(acctB, "beta")],
          next_cursor: "c2",
        }),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      const received = [];
      await assert.rejects(
        async () => {
          for await (const item of client.iterServiceAccounts(
            { path: { org_id: orgId } },
            { maxItems: 1 },
          )) {
            received.push(item);
          }
        },
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.type, "urn:proofline:sdk:pagination-limit");
          assert.match(error.detail, /maxItems=1/);
          return true;
        },
      );
      assert.deepEqual(
        received.map((a) => a.id),
        [acctA],
      );
      assert.equal(fixture.calls.length, 1);
    },
  );

  await t.test(
    "breaking after maxItems completes without throwing",
    async (t) => {
      const fixture = await server(t, (_req, res) =>
        json(res, 200, {
          items: [account(acctA, "alpha"), account(acctB, "beta")],
          next_cursor: "c2",
        }),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      const received = [];
      for await (const item of client.iterServiceAccounts(
        { path: { org_id: orgId } },
        { maxItems: 1 },
      )) {
        received.push(item);
        break;
      }
      assert.deepEqual(
        received.map((a) => a.id),
        [acctA],
      );
      assert.equal(fixture.calls.length, 1);
    },
  );
});

test("iterServiceAccounts rejects cursor cycles and malformed server cursors", async (t) => {
  const cases = [
    { name: "empty string cursor", returned: "" },
    { name: "whitespace cursor", returned: "bad cursor" },
    { name: "control character cursor", returned: "c2\n" },
    {
      name: "oversized cursor",
      returned: "a".repeat(8_193),
    },
  ];
  for (const entry of cases) {
    await t.test(entry.name, async (t) => {
      const fixture = await server(t, (_req, res) =>
        json(res, 200, {
          items: [account(acctA, "alpha")],
          next_cursor: entry.returned,
        }),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        async () => {
          for await (const _item of client.iterServiceAccounts({
            path: { org_id: orgId },
          })) {
            // consume
          }
        },
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.status, 0);
          assert.equal(error.type, "urn:proofline:sdk:invalid-response");
          return true;
        },
      );
    });
  }

  await t.test("repeated cursor on page 2", async (t) => {
    const pages = [
      { items: [account(acctA, "alpha")], next_cursor: "c2" },
      { items: [account(acctB, "beta")], next_cursor: "c2" },
    ];
    const fixture = await server(t, (_req, res, calls) =>
      json(res, 200, pages[calls.length - 1]),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    await assert.rejects(
      async () => {
        for await (const _item of client.iterServiceAccounts({
          path: { org_id: orgId },
        })) {
          // consume
        }
      },
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        return true;
      },
    );
  });

  await t.test(
    "cursor cycle back to an earlier page (c2 -> c3 -> c2)",
    async (t) => {
      const pages = [
        { items: [account(acctA, "alpha")], next_cursor: "c2" },
        { items: [account(acctB, "beta")], next_cursor: "c3" },
        { items: [account(acctC, "gamma")], next_cursor: "c2" },
      ];
      const fixture = await server(t, (_req, res, calls) =>
        json(res, 200, pages[calls.length - 1]),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        async () => {
          for await (const _item of client.iterServiceAccounts({
            path: { org_id: orgId },
          })) {
            // consume
          }
        },
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.type, "urn:proofline:sdk:invalid-response");
          return true;
        },
      );
    },
  );
});

test("iterServiceAccounts rejects cross-page metadata conflicts, duplicate keys/grants, and out-of-order IDs", async (t) => {
  await t.test("conflicting name across pages", async (t) => {
    const pages = [
      { items: [account(acctA, "alpha", [key(1)])], next_cursor: "c2" },
      { items: [account(acctA, "alpha-renamed", [key(2)])], next_cursor: null },
    ];
    const fixture = await server(t, (_req, res, calls) =>
      json(res, 200, pages[calls.length - 1]),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    await assert.rejects(
      async () => {
        for await (const _item of client.iterServiceAccounts({
          path: { org_id: orgId },
        })) {
          // consume
        }
      },
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        assert.match(error.detail, /metadata changed/i);
        return true;
      },
    );
  });

  await t.test("conflicting enabled flag across pages", async (t) => {
    const pages = [
      {
        items: [account(acctA, "alpha", [key(1)], [], true)],
        next_cursor: "c2",
      },
      {
        items: [account(acctA, "alpha", [key(2)], [], false)],
        next_cursor: null,
      },
    ];
    const fixture = await server(t, (_req, res, calls) =>
      json(res, 200, pages[calls.length - 1]),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    await assert.rejects(
      async () => {
        for await (const _item of client.iterServiceAccounts({
          path: { org_id: orgId },
        })) {
          // consume
        }
      },
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        return true;
      },
    );
  });

  await t.test(
    "duplicate key ID across pages (case-insensitive)",
    async (t) => {
      const k1 = key(1);
      const pages = [
        { items: [account(acctA, "alpha", [k1])], next_cursor: "c2" },
        {
          items: [
            account(acctA, "alpha", [{ ...k1, id: k1.id.toUpperCase() }]),
          ],
          next_cursor: null,
        },
      ];
      const fixture = await server(t, (_req, res, calls) =>
        json(res, 200, pages[calls.length - 1]),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        async () => {
          for await (const _item of client.iterServiceAccounts({
            path: { org_id: orgId },
          })) {
            // consume
          }
        },
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.type, "urn:proofline:sdk:invalid-response");
          assert.match(error.detail, /duplicate key/i);
          return true;
        },
      );
    },
  );

  await t.test("duplicate grant ID across pages", async (t) => {
    const g1 = grant(1, repo1);
    const pages = [
      { items: [account(acctA, "alpha", [], [g1])], next_cursor: "c2" },
      { items: [account(acctA, "alpha", [], [g1])], next_cursor: null },
    ];
    const fixture = await server(t, (_req, res, calls) =>
      json(res, 200, pages[calls.length - 1]),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    await assert.rejects(
      async () => {
        for await (const _item of client.iterServiceAccounts({
          path: { org_id: orgId },
        })) {
          // consume
        }
      },
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        assert.match(error.detail, /duplicate repository grant/i);
        return true;
      },
    );
  });

  await t.test("out-of-order accounts on same page emit nothing", async (t) => {
    const fixture = await server(t, (_req, res) =>
      json(res, 200, {
        items: [account(acctB, "beta"), account(acctA, "alpha")],
        next_cursor: null,
      }),
    );
    const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
    const received = [];
    await assert.rejects(
      async () => {
        for await (const item of client.iterServiceAccounts({
          path: { org_id: orgId },
        })) {
          received.push(item);
        }
      },
      (error) => {
        assert(error instanceof ProoflineError);
        assert.equal(error.type, "urn:proofline:sdk:invalid-response");
        assert.match(error.detail, /ascending ID order/i);
        return true;
      },
    );
    assert.deepEqual(received, []);
  });

  await t.test(
    "already-emitted account reappearing on a later page",
    async (t) => {
      const pages = [
        {
          items: [account(acctA, "alpha"), account(acctB, "beta")],
          next_cursor: "c2",
        },
        { items: [account(acctA, "alpha")], next_cursor: null },
      ];
      const fixture = await server(t, (_req, res, calls) =>
        json(res, 200, pages[calls.length - 1]),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        async () => {
          for await (const _item of client.iterServiceAccounts({
            path: { org_id: orgId },
          })) {
            // consume
          }
        },
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.type, "urn:proofline:sdk:invalid-response");
          return true;
        },
      );
    },
  );
});

test("iterServiceAccounts rejects malformed response envelopes and records", async (t) => {
  const badPayloads = [
    { name: "missing items array", body: { next_cursor: null } },
    {
      name: "non-UUID account id",
      body: { items: [account("not-a-uuid", "bad")], next_cursor: null },
    },
    {
      name: "invalid grant access enum",
      body: {
        items: [account(acctA, "alpha", [], [grant(1, repo1, "ADMIN")])],
        next_cursor: null,
      },
    },
    {
      name: "malformed key record",
      body: {
        items: [
          account(acctA, "alpha", [{ id: "not-a-uuid", created_at: "x" }]),
        ],
        next_cursor: null,
      },
    },
  ];
  for (const entry of badPayloads) {
    await t.test(entry.name, async (t) => {
      const fixture = await server(t, (_req, res) =>
        json(res, 200, entry.body),
      );
      const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
      await assert.rejects(
        async () => {
          for await (const _item of client.iterServiceAccounts({
            path: { org_id: orgId },
          })) {
            // consume
          }
        },
        (error) => {
          assert(error instanceof ProoflineError);
          assert.equal(error.type, "urn:proofline:sdk:invalid-response");
          return true;
        },
      );
    });
  }
});

test("iterServiceAccounts refuses invalid arguments with TypeError before any HTTP request", async (t) => {
  const fixture = await server(t, (_req, res) =>
    json(res, 200, { items: [], next_cursor: null }),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });

  const invalidCalls = [
    [{ path: { org_id: "not-a-uuid" } }, {}],
    [{ path: { org_id: orgId }, query: "invalid" }, {}],
    [{ path: { org_id: orgId }, query: [] }, {}],
    [{ path: { org_id: orgId }, query: { limit: 0 } }, {}],
    [{ path: { org_id: orgId }, query: { limit: 101 } }, {}],
    [{ path: { org_id: orgId }, query: { limit: 1.5 } }, {}],
    [{ path: { org_id: orgId }, query: { cursor: "c2" } }, {}],
    [{ path: { org_id: orgId }, query: { cursor: "" } }, {}],
    [{ path: { org_id: orgId }, query: { cursor: "has space" } }, {}],
    [{ path: { org_id: orgId }, query: { cursor: 123 } }, {}],
    [{ path: { org_id: orgId } }, { maxPages: 0 }],
    [{ path: { org_id: orgId } }, { maxPages: 1_001 }],
    [{ path: { org_id: orgId } }, { maxItems: 0 }],
    [{ path: { org_id: orgId } }, { maxItems: 100_001 }],
    [{ path: { org_id: orgId } }, null],
    [{ path: { org_id: orgId } }, []],
  ];

  for (const [params, options] of invalidCalls) {
    await assert.rejects(async () => {
      for await (const _item of client.iterServiceAccounts(params, options)) {
        // consume
      }
    }, TypeError);
  }
  assert.equal(fixture.calls.length, 0);

  // Explicit null or undefined cursor is treated as omitted.
  for (const omitted of [null, undefined]) {
    const received = [];
    for await (const item of client.iterServiceAccounts({
      path: { org_id: orgId },
      query: { limit: 50, cursor: omitted },
    })) {
      received.push(item);
    }
    assert.deepEqual(received, []);
  }
  assert.equal(fixture.calls.length, 2);
});

test("iterServiceAccounts merges consecutive fragments on the same page and isolates yielded arrays", async (t) => {
  const pages = [
    {
      items: [
        account(acctA, "alpha", [key(1)], []),
        account(acctA, "alpha", [key(2)], [grant(1, repo1)]),
        account(acctB, "beta", [key(3)], []),
      ],
      next_cursor: "c2",
    },
    {
      items: [account(acctB, "beta", [key(4)], [grant(2, repo2, "WRITE")])],
      next_cursor: null,
    },
  ];
  const fixture = await server(t, (_req, res, calls) =>
    json(res, 200, pages[calls.length - 1]),
  );
  const client = new ProoflineClient({ baseUrl: fixture.baseUrl, token });
  const received = [];
  for await (const item of client.iterServiceAccounts({
    path: { org_id: orgId },
  })) {
    received.push(item);
    // Mutating a yielded item must not corrupt subsequent merges.
    item.keys.push(key(9));
  }
  assert.equal(received.length, 2);
  assert.equal(received[0].id, acctA);
  assert.deepEqual(
    received[0].keys.slice(0, 2).map((k) => k.id),
    [key(1).id, key(2).id],
  );
  assert.equal(received[1].id, acctB);
  assert.deepEqual(
    received[1].keys.slice(0, 2).map((k) => k.id),
    [key(3).id, key(4).id],
  );
});
