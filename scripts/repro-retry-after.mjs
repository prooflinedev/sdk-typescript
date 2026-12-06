// Minimal reproduction: a review wait rejects with the server's 503 instead of
// honoring a Retry-After that fits inside its own deadline.
//
//   pnpm build && node scripts/repro-retry-after.mjs
//
// Pass a different build as the first argument:
//   node scripts/repro-retry-after.mjs /path/to/dist/index.js
//
// The server answers the first review read with 503 + Retry-After: 90, and the
// second with a completed review. The caller allows ten minutes. Documented
// behavior (proofline.sh/docs/sdks): the wait stops early only when the retry
// delay would reach or pass the remaining budget, so it should wait 90 seconds
// and finish COMPLETED after two reads.
import { once } from "node:events";
import { createServer } from "node:http";

const entry =
  process.argv[2] ?? new URL("../dist/index.js", import.meta.url).href;
const { ProoflineClient } = await import(entry);

const orgId = "00000000-0000-7000-8000-000000000001";
const reviewId = "00000000-0000-7000-8000-000000000002";
const token = "plp_customer_canary_3331";

// Compress the retry sleep so the repro finishes in a second, and record what
// the client asked for. Shorter timers, such as the server's keep-alive, pass
// through untouched.
const original = globalThis.setTimeout;
const slept = [];
globalThis.setTimeout = (callback, delay, ...rest) => {
  if (delay < 30_000) return original(callback, delay, ...rest);
  slept.push(delay);
  return original(callback, 0, ...rest);
};

const review = {
  id: reviewId,
  public_key: "review-3331",
  kind: "PULL_REQUEST",
  status: "COMPLETED",
  assessment_count: 1,
  environment_display_names: ["production"],
  finding_count: 0,
  trigger_origin: "MANUAL",
  publication: "WITHHELD",
  created_at: "2026-09-30T12:00:00Z",
  stoppable: false,
  related_reviews: [],
  subjects: [],
  assessments: [
    {
      id: "00000000-0000-7000-8000-000000000003",
      environment_display_name: "production",
      status: "COMPLETED",
      domains: [],
      findings: [],
      release_evidence_gap: null,
      checks: { receipt_recorded: true, status: "READY", families: [] },
    },
  ],
  actions: {
    promote_findings: false,
    rerun: false,
    publish: false,
    stop: false,
    validate_findings: false,
  },
};

let reads = 0;
const http = createServer((request, response) => {
  reads += 1;
  const headers = { "Content-Type": "application/json" };
  if (reads === 1) headers["Retry-After"] = "90";
  response.writeHead(reads === 1 ? 503 : 200, headers);
  response.end(
    JSON.stringify(
      reads === 1
        ? { type: "urn:proofline:unavailable", detail: "try again shortly" }
        : review,
    ),
  );
});
http.listen(0, "127.0.0.1");
await once(http, "listening");
const baseUrl = `http://127.0.0.1:${http.address().port}`;

try {
  const outcome = await new ProoflineClient({ baseUrl, token }).waitForReview(
    orgId,
    reviewId,
    { timeoutMs: 10 * 60_000 },
  );
  console.log(`outcome ${outcome.status} after ${reads} reads, slept ${slept}`);
} catch (error) {
  console.log(
    `threw ${error.constructor.name}${error.status === undefined ? "" : ` ${error.status}`}: ${error.message} after ${reads} reads, slept ${slept}`,
  );
} finally {
  globalThis.setTimeout = original;
  http.close();
}
