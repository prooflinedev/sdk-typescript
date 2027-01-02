import assert from "node:assert/strict";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import test from "node:test";
import { ProoflineClient, ProoflineError } from "../dist/index.js";

const orgId = "00000000-0000-7000-8000-000000000001";
const token = "plp_export_chunks_test_token";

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

test("export chunks pipe one CSV header and original quoted records to a file", async (t) => {
  const header = 'dataset_version,"claim ""id""\nlabel",details';
  const first = '1,"comma, quote "" and\nnewline","{""nested"":true}"';
  const second = '1,"next\r\nrecord",last\r\n';
  const pages = [
    `${header}\r\n`,
    `${header}\r\n${first}`,
    `${header}\n${second}`,
    header,
  ];
  const { baseUrl, calls } = await server(t, (_request, response, seen) => {
    const index = seen.length - 1;
    response.writeHead(200, {
      "content-type": "text/csv",
      "x-proofline-export-version": "1",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
      ...(index < 3
        ? { "x-proofline-export-next-cursor": `page-${index + 2}` }
        : {}),
    });
    response.end(pages[index]);
  });
  const work = await mkdtemp(join(tmpdir(), "sdk-export-stream-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const file = join(work, "reviews.csv");
  const client = new ProoflineClient({ baseUrl, token });
  await pipeline(
    Readable.from(
      client.iterExportChunks({
        path: { org_id: orgId, dataset: "reviews" },
        query: {
          from: "2026-10-01T00:00:00Z",
          to: "2026-10-25T00:00:00Z",
          format: "csv",
        },
      }),
    ),
    createWriteStream(file),
  );
  assert.equal(
    await readFile(file, "utf8"),
    `${header}\r\n${first}\n${second}`,
  );
  assert.equal(calls.length, 4);
});

test("export chunks separate NDJSON pages and fetch only when consumed", async (t) => {
  const bodies = [
    '{"dataset_version":1,"nested":{"text":"first"}}',
    "",
    '{"dataset_version":1,"text":"last"}\n',
  ];
  const { baseUrl, calls } = await server(t, (_request, response, seen) => {
    const index = seen.length - 1;
    response.writeHead(200, {
      "content-type": "application/x-ndjson",
      "x-proofline-export-version": "1",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
      ...(index < 2
        ? { "x-proofline-export-next-cursor": `page-${index + 2}` }
        : {}),
    });
    response.end(bodies[index]);
  });
  const client = new ProoflineClient({ baseUrl, token });
  const parameters = {
    path: { org_id: orgId, dataset: "finding_outcomes" },
    query: {
      from: "2026-10-01T00:00:00Z",
      to: "2026-10-25T00:00:00Z",
      group_by: "repository",
    },
  };
  const chunks = client.iterExportChunks(parameters);
  assert.equal(calls.length, 0);
  assert.deepEqual(await chunks.next(), {
    done: false,
    value: `${bodies[0]}\n`,
  });
  assert.equal(calls.length, 1);
  parameters.path.org_id = "another-organization";
  parameters.query.from = "2026-10-20T00:00:00Z";
  assert.deepEqual(await chunks.next(), { done: false, value: bodies[2] });
  assert.equal(calls.length, 3);
  assert.deepEqual(await chunks.next(), { done: true, value: undefined });
  const sent = new URL(calls[2].url, baseUrl);
  assert.match(sent.pathname, new RegExp(`/organizations/${orgId}/`));
  assert.equal(sent.searchParams.get("from"), "2026-10-01T00:00:00Z");
  assert.equal(sent.searchParams.get("group_by"), "repository");
});

test("stopping export chunks does not request another page", async (t) => {
  const { baseUrl, calls } = await server(t, (_request, response) => {
    response.writeHead(200, {
      "content-type": "application/x-ndjson",
      "x-proofline-export-version": "1",
      "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
      "x-proofline-export-next-cursor": "next",
    });
    response.end('{"dataset_version":1}\n');
  });
  const client = new ProoflineClient({ baseUrl, token });
  for await (const _ of client.iterExportChunks({
    path: { org_id: orgId, dataset: "reviews" },
    query: { from: "2026-10-01T00:00:00Z", to: "2026-10-25T00:00:00Z" },
  }))
    break;
  assert.equal(calls.length, 1);
});

test("export chunks refuse changed CSV headers and preserve pagination and HTTP errors", async (t) => {
  for (const mode of ["header", "cycle", "limit", "http"]) {
    await t.test(mode, async (t) => {
      const { baseUrl, calls } = await server(t, (_request, response, seen) => {
        const second = seen.length === 2;
        if (second && mode === "http")
          return json(response, 403, { detail: "not authorized" });
        response.writeHead(200, {
          "content-type": "text/csv",
          "x-proofline-export-version": "1",
          "x-proofline-export-settled-until": "2026-10-25T00:00:00Z",
          ...(!second || mode === "cycle"
            ? { "x-proofline-export-next-cursor": "next" }
            : {}),
        });
        response.end(
          `dataset_version,${second && mode === "header" ? "different" : "claim"}\n1,example\n`,
        );
      });
      const client = new ProoflineClient({ baseUrl, token });
      const chunks = client.iterExportChunks(
        {
          path: { org_id: orgId, dataset: "reviews" },
          query: {
            from: "2026-10-01T00:00:00Z",
            to: "2026-10-25T00:00:00Z",
            format: "csv",
          },
        },
        { maxPages: mode === "limit" ? 1 : 100 },
      );
      assert.equal(
        (await chunks.next()).value,
        "dataset_version,claim\n1,example\n",
      );
      const expected = {
        header: "invalid-response",
        cycle: "invalid-pagination",
        limit: "pagination-limit",
      }[mode];
      await assert.rejects(
        chunks.next(),
        (error) =>
          error instanceof ProoflineError &&
          (mode === "http"
            ? error.status === 403
            : error.type === `urn:proofline:sdk:${expected}`),
      );
      assert.equal(calls.length, mode === "limit" ? 1 : 2);
    });
  }
});
