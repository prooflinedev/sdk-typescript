# @proofline/sdk

`@proofline/sdk` is the typed TypeScript client for the [Proofline](https://proofline.sh) review API. It reads and requests reviews with a scoped API token, and supports pagination, waiting for a review, retries, and typed errors. It requires Node 22 or newer.

```sh
npm install @proofline/sdk
```

```typescript
import { ProoflineClient } from "@proofline/sdk";

const client = new ProoflineClient({
  baseUrl: "https://proofline.sh",
  token: process.env.PROOFLINE_TOKEN!,
});
```

When no token is passed, the client reads `PROOFLINE_TOKEN`, keeps it in memory, and redacts it from diagnostic output. When no `baseUrl` is passed, it reads `PROOFLINE_BASE_URL` and otherwise uses `https://proofline.sh`, as the CLI does, so `new ProoflineClient()` works for the hosted service. An empty variable counts as unset, and a value that is not an HTTPS origin or a loopback HTTP origin is refused by name. The [SDK guide](https://proofline.sh/docs/sdks/) and [API reference](https://proofline.sh/docs/api/) cover every operation.

This repository is the published distribution of the Proofline TypeScript SDK. The public OpenAPI contract in `openapi.public.json` generates `src/operations.ts` and `src/schema.d.ts`. The transport in `src/transport.ts`, client helpers, and tests in `tests/` are hand-written. Open an [issue](https://github.com/prooflinedev/sdk-typescript/issues) for changes to the OpenAPI contract, generated code, or workflows. Pull requests are welcome for the hand-written parts.

## Resolve a repository

Pass the registered host and the full repository path, including any GitLab subgroups, to `resolveSourceRepository`. Use `host: "gitlab.com"` for GitLab.com. For a self-managed instance, include any registered port and subpath in `host`. The token needs `reviews:read` and access to the repository.

If two subgroups each have a project named `project`, use the resolved repository ID to list reviews for the intended project. This example looks up merge request 42 in `group/sub/project` on a GitLab instance hosted under `/gitlab`.

```typescript
const repository = await client.resolveSourceRepository({
  path: { org_id: organizationId },
  query: {
    provider: "gitlab",
    host: "git.corp.example:8443/gitlab",
    full_name: "group/sub/project",
  },
});
const repositoryId = repository.repository_id;
const reviews = await client.listPullRequestReviews({
  path: {
    org_id: organizationId,
    repository: "project",
    pull_request_number: 42,
  },
  query: { repository: repositoryId },
});
```

A provider object ID can replace `full_name` on the same host. For later requests, use the returned Proofline `repository_id`, which also resolves on its own within the organization.

Pass only the leaf repository name as `path.repository` to `listPullRequestReviews`, `iterPullRequestReviews` and `getPullRequestReview`. For `group/sub/project`, pass `"project"`. A slash (`/`) in the name rejects with a `TypeError` before any request.

`getPullRequestReview` has no repository ID filter. When project names collide, choose the run from the filtered list and call `getReview` with its review ID.

## Errors and refusals

A refused request throws `ProoflineError` with the server problem's `status`, `type`, `title` and `detail`. When the repository's setup prevents a review from starting, the error also carries `refusal`, whose `reason` names the setting to change, such as `NO_LINKED_ENVIRONMENT` or `ENVIRONMENT_NOT_READY`, and `repositoryName`. A refusal that does not match the public contract keeps its status, `title` and `detail` with the type `urn:proofline:sdk:invalid-response` and no `refusal`.

A `402` means Proofline couldn't fund the review or rerun. No review started. The error has `status`, `type` and `detail`, with no `refusal`. An active [hosted trial](https://proofline.sh/help/billing/#check-the-hosted-trial) can cover an eligible pull request or merge request review even when the shared credit balance is zero.

- The hosted trial covers about 10 reviews or lasts one calendar month, whichever comes first. Billing shows the deadline in UTC. The trial keeps its last five reviews for pull requests and merge requests you choose, until that deadline. Once only those are left, an automatic review with no other funding ends incomplete with the reason code `OUT_OF_CREDITS`. To use a reserved review, call `requestReview` without a `body`, which starts a new review in place of the stopped one, or call `rerunReview`.
- Commit, local patch, named-file and whole-repository reviews are outside both the hosted trial and the Free tier. They can run on your organization's own provider key when the repository's review model uses it. Otherwise they need hosted funding, and a request without it returns HTTP `402`. A GitLab account requesting a commit, local patch or named-file review also needs a seat.
- For hosted reviews, check the author's plan and whether their seat allows spending organization credits. You can [buy credits](https://proofline.sh/help/billing/#buy-credits) only when your deployment enables credit checkout.
- For pull request and merge request code reviews on the Free tier, [configure your organization's own provider API key](https://proofline.sh/help/review-models/#configure-provider-access). Check the repository's effective review model, including any override. It must use your organization's active key. A Proofline-hosted override still needs hosted funding. If your organization requires zero retention, you can't use your own key. Your provider bills you for model usage.
- For a pull request or merge request review that uses your key, check whether the author has a paid plan or a workspace plan includes the review. In either case, Proofline charges credits for verification VM time. Otherwise, Proofline records that time without spending a trial slot or organization credits.
- If a hosted environment check ran out of funding in an automatic pull request or merge request review because the hosted trial reserves its last five reviews, call `requestReview` without a `body` or `rerunReview` to use one of them. Otherwise, restore hosted credits before retrying: buy them when checkout is available, redeem a promo code, or contact sales about hosted funding or a partner credit pool. Changing the code review model alone won't cover a hosted environment check.
- [Contact sales](https://proofline.sh/contact/) to ask about a credit pool for strategic design partners.

When the problem carries a stable `code`, the error exposes it as `code`: a `403` with `private_beta_required` means the organization is not admitted to that feature's private beta, so a retry will not succeed until Proofline admits it. Without a code, `code` is `undefined`. The token is redacted from every text field, and `String(error)`, `inspect(error)` and `JSON.stringify(error)` show only the status.

Use `client.requestReview` to review the current head of a GitHub pull request or GitLab merge request. Set `path.number` to the pull request number or the merge request IID within the project. For merge request `!12`, pass `12`.

```typescript
import { ProoflineError } from "@proofline/sdk";

try {
  await client.requestReview({
    path: { org_id: organizationId, repo_id: repositoryId, number: 12 },
  });
} catch (error) {
  if (!(error instanceof ProoflineError) || error.refusal === undefined) throw error;
  if (error.refusal.reason === "NO_LINKED_ENVIRONMENT")
    console.error(`Turn on code review for ${error.repositoryName} in its code review settings.`);
  else console.error(error.detail);
}
```

## Reuse a cached settings schema

`getConfigurationSchemaWithRevision` returns the settings schema as `body` with its `etag`. Pass that value as `If-None-Match` on the next read. If the schema still matches, the result is `NotModified`: `notModified` is `true` and there is no `body`, so keep the cached one. Otherwise the result is a `RevisionResponse` with the new `body` and `etag`.

```ts
import type { ProoflineClient, RevisionResponse, components } from "@proofline/sdk";

type Schema = components["schemas"]["ConfigurationSchema"];
let cached: RevisionResponse<Schema> | undefined;

async function settingsSchema(client: ProoflineClient, orgId: string) {
  const result = await client.getConfigurationSchemaWithRevision({
    path: { org_id: orgId },
    ...(cached?.etag ? { header: { "If-None-Match": cached.etag } } : {}),
  });
  if (result.body) cached = result;
  return cached?.body;
}
```

A `403` or `404` throws `ProoflineError` even when you pass a validator. `getConfigurationSchema` returns only the body, so it throws `ProoflineError` with status `304` for a matching validator.

## Paginating reviews

`client.iterReviews` yields individual reviews and follows page cursors automatically. When you start iterating, the SDK checks these inputs and throws a `TypeError` before the first HTTP request if any are invalid.

- Set `path.org_id` to the organization's UUID.
- To filter by repository or environment, pass its UUID as `query.repository` or `query.environment`.
- To resume, pass the previous page's `next_cursor` unchanged as `query.cursor`. It must be a nonempty string without whitespace or ASCII control characters.
- To set the page size, pass an integer from 1 to 100 as `query.limit`.
- To bound the iteration, pass `maxPages` (an integer from 1 to 1,000, default 100) or `maxItems` (an integer from 1 to 100,000, default 10,000) in the second argument. If more reviews remain at either bound, the SDK throws a `ProoflineError` with type `urn:proofline:sdk:pagination-limit`.

The SDK omits `query.repository`, `query.environment`, `query.cursor` and `query.limit` when their values are `null` or `undefined`.

`client.iterPullRequestReviews` follows one pull request or merge request's review runs across pages, with the same bounds and cursor checks. Pass the leaf repository name and the pull request number or merge request IID in the path. The repository, pull request number, filters and cursor from the first call are kept on every page.

```typescript
for await (const review of client.iterPullRequestReviews({
  path: {
    org_id: organizationId,
    repository: "repo",
    pull_request_number: 42,
  },
  query: { status: "COMPLETED" },
})) {
  console.log(review.id, review.status);
}
```

## Waiting for a review

`client.waitForReview(organizationId, reviewId, { timeoutMs, headCommitSha })` polls one review for up to 20 minutes by default. Pass the pull request or merge request head as `headCommitSha` to accept a result only for that commit. The SDK requires 40 or 64 ASCII hexadecimal characters and compares the SHA on every read, ignoring case. An invalid SHA raises `TypeError` before the first request.

In a GitLab merged results pipeline, `CI_COMMIT_SHA` identifies the merge commit. Use the source branch SHA when GitLab provides it. In a regular merge request pipeline, `CI_COMMIT_SHA` identifies the source head.

```typescript
const headCommitSha =
  process.env.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA || process.env.CI_COMMIT_SHA;
if (!headCommitSha) throw new Error("Missing merge request head SHA");

const outcome = await client.waitForReview(organizationId, reviewId, {
  headCommitSha,
});
if (outcome.status !== "COMPLETED") console.error(outcome.status, outcome.reason);
```

In a GitHub Actions `pull_request` workflow, use `github.event.pull_request.head.sha` because `GITHUB_SHA` identifies the merge commit.

In versions before 15.4.0, `waitForReview` returned `INCOMPLETE` with `CHECK_RECEIPT_ABSENT` for a review whose environments were all checked. From 15.4.0 on, it returns `COMPLETED` when `outcome.review.environment_coverage` is `CHECKED` and no gap remains, and `renderReviewSarif` follows the same rule. A missing, unfinished or unqualified environment check still returns `INCOMPLETE`.

A `COMPLETED` review can have findings. Read what the environment checks found in `outcome.environmentFindings`: the findings of each assessment and `groupReviewFindings` do not hold them. They have no severity, so `renderReviewSarif` names each one in a notification instead of a result.

If the review names a different head, the wait returns `INCOMPLETE` immediately, even during `PENDING` or `RUNNING`. The last gap has reason code `HEAD_COMMIT_MISMATCH`. Check the current source head after a force-push and request a review for the commit you need.

If the last review names no head when the wait ends, the SDK appends `HEAD_COMMIT_UNAVAILABLE` and returns `INCOMPLETE` unless the outcome is already `FAILED`, `STOPPED` or `TIMED_OUT`. Without `headCommitSha`, the SDK skips the comparison. Omit it for a patch review, whose head is a derived revision ID.

Set `timeoutMs` in milliseconds. With `timeoutMs: 0`, the SDK makes no request. A `TIMED_OUT` result keeps the last review the SDK read, if any. Its reason describes the timeout and last observed status unless the review names no head and you supplied `headCommitSha`.

Every outcome includes a `reviewUrl` on the configured origin. The link encodes each UUID as 22 case-sensitive Base64url characters. Keep passing hyphenated UUIDs to the SDK. API requests and returned review IDs still use UUIDs.

Hosted console build `fb72513f12971fe5` (December 25, 2026) was the first to open both compact review links and older links with hyphenated UUIDs. If you use another origin, verify that its console accepts both forms before upgrading the SDK. The SDK makes no request to check the console version.

## Coverage uploads

Coverage uploads are in private beta. When the organization selected for the call is not admitted, the call throws `ProoflineError` with HTTP status `403` and `code` `"private_beta_required"`.

To request access, an administrator of that organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console and selects Show features in private beta. They choose Request access for **PR automation** on GitHub.com and GitHub Enterprise Server or **Merge request automation** on GitLab.

Upload CI coverage reports with a repository-restricted token that holds `coverage:write`. The token holder needs current write access to the GitHub repository, or the Developer role or higher on the GitLab project. Set `PROOFLINE_TOKEN` to that token and pass the full lowercase 40-character SHA of the commit the tests ran on.

```typescript
import { readFile } from "node:fs/promises";

const report = await client.uploadCoverageReports(
  { path: { org_id: organizationId, repo_id: repositoryId } },
  {
    tested_sha: testedCommitSha,
    reports: [
      { name: "lcov.info", content: await readFile("coverage/lcov.info", "utf8") },
    ],
  },
);
console.log(report.report_id, report.created);
```

To upload reports straight from disk, `uploadCoverageFiles` reads each file as UTF-8 text and names it by its path relative to `root`, which defaults to the working directory. Pass `{ path, name }` to choose a different report name.

```typescript
const report = await client.uploadCoverageFiles(
  { path: { org_id: organizationId, repo_id: repositoryId } },
  {
    tested_sha: testedCommitSha,
    files: ["coverage/lcov.info", { path: "go/cover.out", name: "go/coverage.out" }],
  },
);
```

The helper validates the commit SHA, the count of 1 to 50 reports, unique report names, UTF-8 content, and the 30 MiB body limit before sending a request. Each name must be a relative path with nonempty components. The helper refuses `.` and `..` components, backslashes, NUL characters, and a colon in the first component on every host. Invalid input raises a `TypeError`. File system errors such as a missing report retain their original error codes.

The helper reads reports in 64 KiB chunks and enforces the shared JSON-encoded body limit as it reads, even if a file grows after the initial size check. The limit includes the commit SHA, report names, JSON escaping, and the surrounding JSON. The helper preserves report text, including byte-order marks. Finish writing reports before uploading them to get a consistent view of their contents.

Send 1 to 50 LCOV, Cobertura XML, JaCoCo XML, or Go cover reports in a JSON body of at most 30 MiB. Each report name must be a unique relative path, and content must be the original report text. Repeating an identical upload returns the existing report with `created: false`. An upload receipt records evidence; it does not indicate that a coverage check is met.

## Review exports

Analytics exports are in private beta. When the organization selected for the call is not admitted, the call throws `ProoflineError` with HTTP status `403` and `code` `"private_beta_required"`.

To request access, an administrator of that organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console and selects Show features in private beta. They choose Request access for **PR automation** on GitHub.com and GitHub Enterprise Server or **Merge request automation** on GitLab.

`exportReviews` reads one CSV or NDJSON page through the bounded transport. Export tokens require `analytics:read`. Each call returns the original text, decoded rows, dataset version, settled horizon, and an optional next cursor. CSV cells remain strings, including nested JSON cells, while NDJSON retains JSON values. Each CSV page includes its own header.

Both `exportReviews` and `iterExportPages` reject invalid export parameters with a `TypeError` before sending a request. The iterator checks the parameters when you request the first page.

- Set `path.dataset` to `reviews`, `finding_outcomes`, `finding_validations`, `spend`, or `findings`.
- Use RFC 3339 timestamps of at most 64 characters for `query.from` and `query.to`. Include `Z`, `z`, or a numeric offset such as `+05:30`. The start must precede the end by at most 31 days.
- Only `finding_outcomes` accepts `query.group_by`. Choose `repository` (the default), `environment`, `risk_domain`, `severity`, or `subject_kind`.
- Pass `query.cursor` unchanged from the previous page. It must be a nonempty string of at most 8,192 UTF-8 bytes with no whitespace or ASCII control characters. The SDK omits `null` and `undefined`.

To read subsequent pages, repeat the call with the returned cursor and the same dataset, window, format, and grouping. A missing next cursor marks the last page.

```typescript
const page = await client.exportReviews({
  path: { org_id: process.env.PROOFLINE_ORGANIZATION_ID!, dataset: "reviews" },
  query: { from: "2026-10-01T00:00:00Z", to: "2026-10-25T00:00:00Z", format: "csv" },
});
process.stdout.write(page.text);
// Continue with query.cursor = page.nextCursor when it is not null.
```

`iterExportPages` follows the cursors for you, sending every page with the first call's dataset, window, format and grouping.

```typescript
for await (const page of client.iterExportPages({
  path: { org_id: process.env.PROOFLINE_ORGANIZATION_ID!, dataset: "reviews" },
  query: { from: "2026-10-01T00:00:00Z", to: "2026-10-25T00:00:00Z" },
})) {
  for (const row of page.rows) console.log(row);
}
```

Set `query.cursor` to resume an export. Iteration stops only when a page has no next cursor, including after a page with no rows. If the server returns an empty or repeated cursor, the iterator throws `ProoflineError` with type `urn:proofline:sdk:invalid-pagination`, and the page that carries it is not yielded. The default bound is 100 pages; pass `{ maxPages }` with an integer from 1 to 1000. Running out of pages while a cursor remains throws `urn:proofline:sdk:pagination-limit`, so a partial export never looks complete.

`iterExportChunks` yields the same export as text for one output. CSV output keeps the original cells and has one header. Pages are fetched as the output accepts them:

```typescript
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

await pipeline(
  Readable.from(
    client.iterExportChunks({
      path: { org_id: process.env.PROOFLINE_ORGANIZATION_ID!, dataset: "reviews" },
      query: { from: "2026-10-01T00:00:00Z", to: "2026-10-25T00:00:00Z", format: "csv" },
    }),
  ),
  createWriteStream("reviews.csv"),
);
```

It has the same bounds and errors as `iterExportPages`. A CSV header that changes between pages throws `urn:proofline:sdk:invalid-response`. When an export fails, the file keeps the chunks already written. The chunks carry no cursor, so to get past the page limit, start again with a higher `maxPages`, or use `iterExportPages` to resume.

## Wait for a finding or fix re-check

`requestRecheck` asks Proofline to check a finding or fix pull request at a pushed commit. A `pending` response means the engine has not answered yet. Pass that receipt to `waitForRecheck` to wait for that exact attempt:

```typescript
const attempt = await client.requestRecheck(
  { path: { org_id: organizationId } },
  { subject: "finding", id: findingId, commit_sha: pushedCommitSha },
);
const result = await client.waitForRecheck(organizationId, attempt, {
  timeoutMs: 120_000,
});
if (result.status === "COMPLETED") {
  console.log(result.recheck.outcome, result.recheck.reason);
} else {
  console.log(result.reason, result.recheck);
}
```

The helper makes only reads and keeps the receipt's subject, commit and deciding record fixed, even if another push starts a newer attempt. It supports `finding` and `fix`; evidence re-checks require a console session. A pending receipt without a deciding record is refused with `TypeError` because it cannot identify an exact attempt. An already terminal receipt returns immediately without a request.

The default timeout is 20 minutes. Reads use exponential backoff from 5 seconds up to 60 seconds, and requests, retries and delays share one deadline. `timeoutMs` must be a nonnegative safe integer; zero returns a pending receipt as `TIMED_OUT` without a request. A timeout ends only the local wait; it neither cancels nor requests another server re-check. `TIMED_OUT` retains the last matching observation, initially the supplied receipt. API, network and malformed-response errors still throw.

The API exposes only the latest 20 re-checks of a subject. An attempt temporarily absent from that window is not replaced with a newer one: the helper keeps waiting until it reappears or the deadline expires. If it remains absent, the timeout explanation reports that its outcome is unknown.

`COMPLETED` means the waiting operation received a terminal result. The recorded outcome remains `found`, `not_found` or `not_established`, with the engine's reason unchanged. `not_found` means the engine found no counterexample at that input; it does not establish safety. `not_established` means the engine could not decide. The token needs `reviews:read` for waiting, and requesting a re-check also needs `reviews:request` and live GitHub write access.

## MCP organization selection

Call `client.mcp.listOrganizations()` to list the organizations your MCP OAuth credential can access. Check `isError` on the returned `KnowledgeResult` before reading `structuredContent.data.organizations`.

Use the entry's `organization_id` to select the organization. The other fields help you choose the right one.

- `source.provider` identifies the provider. When it's `github`, `github_login` holds the organization login. When it's `gitlab`, the same field can hold a group path such as `team/platform`.
- `source.host` distinguishes groups with the same path on different hosts, such as `gitlab.com` and `gitlab.example.com`. When available, `source.namespace_url` links to the group or organization.
- `scopes` lists the permissions granted for this organization. For setup or configuration permissions, the entry can also include `delegation` with the affected scopes, the browser session's state and any action needed to restore access.

Every `knowledge` and `fixes` helper accepts an optional organization UUID string. Object-taking methods accept `organization_id` in their argument object. Methods taking scalar arguments accept a final `McpTarget` options object:

```typescript
const organizations = await client.mcp.listOrganizations();
if (organizations.isError) throw new Error("Organization discovery was refused.");
console.log(organizations.structuredContent?.data);
// Set organizationId to the UUID of the organization you intend to use.
const context = await client.fixes.getFixContext(findingId, {
  organization_id: organizationId,
});
const answer = await client.knowledge.askCodebase({
  repository: "owner/name",
  question: "Where is authentication enforced?",
  commit: "FULL_COMMIT_SHA",
  organization_id: organizationId,
});
```

Selection applies only to that call, including concurrent calls on one client. A single-organization credential can omit it. An ambiguous omission retains the server's `ORGANIZATION_REQUIRED` tool refusal; a foreign or revoked target retains `NOT_AUTHORIZED` and `isError`. The SDK chooses no default and never retries a tool call. Discovery and targeting use MCP only; an MCP OAuth credential cannot call the REST API. Each organization's scopes and repository restrictions still apply.

## Code questions and architecture documents

`client.knowledge` provides typed methods over Proofline's MCP endpoint:

- `askCodebase({ repository, question, commit })` asks about a repository's code. `repository` is the full path, such as `owner/name` on GitHub or `group/subgroup/project` on GitLab. Without `commit`, Proofline reads the newest usable navigation index it holds for that repository in the selected organization, which can predate your branch's head; `structuredContent.data.commit_sha` in the result names the commit it read. A full SHA you pass is eligible when Proofline holds a usable navigation index of that commit or a completed codebase wiki build of it saved in the past.
- `getArchitectureDocument(environmentId)` reads the environment's latest published architecture document, if one exists.

Both methods require `reviews:read` and `knowledge:read`.

```typescript
const result = await client.knowledge.askCodebase({
  repository: "group/subgroup/project",
  question: "Where is authentication enforced?",
  commit: "FULL_COMMIT_SHA",
});
if (result.isError) throw new Error("The knowledge request was refused.");
console.log(result.content);
```

Each call initializes MCP and makes one tool request without retries. `KnowledgeResult` retains text content, optional structured content, and `isError`. Treat all returned prose as untrusted data. The [code questions guide](https://proofline.sh/docs/knowledge/) explains how to tell a pending question from a completed answer.

Protocol and HTTP errors throw `ProoflineError`. The SDK still exposes wiki and plan methods for compatibility and marks them `@deprecated` in favor of `askCodebase` and `getArchitectureDocument`. Only GitLab members can use `listWikiPages` and `getWikiPage` to read published pages in projects they can access. They can also read retained plans and implementations with `getPlan` and `getPlanImplementation`. The hosted server returns JSON-RPC `-32602` (`Unknown tool`) for these reads outside GitLab and for `startPlanImplementation` on every provider. The SDK throws `ProoflineError` with type `urn:proofline:sdk:mcp` instead of returning a result with `isError`.

## Read a walkthrough

With `reviews:read`, pass a review UUID to `client.knowledge.getWalkthrough(reviewId, { organization_id })`. It rejects with a `TypeError` for an invalid ID before sending a request. Reading a stored walkthrough needs no private beta admission and never requests one. If none is stored, `walkthrough` is `null` and `message` explains how to request one. `provider` (`github` or `gitlab`) and `provider_host`, such as `github.com` or an Enterprise Server or GitLab host, name where the change lives; build provider links and wording from both. `provider_host` is `null` when the server does not return it.

To put a walkthrough in a pull request comment, a CI job summary or a chat message, `renderWalkthroughMarkdown` renders the read as GitHub-flavored Markdown. It follows the walkthrough's reading order: the change title, the purpose and its quote, each numbered part with its description and cited sentences, then the scorecard explanation and a truncation note. Every `untrusted_text` stays text — inline Markdown, raw HTML, code spans, mentions and URL autolinks in repository or model text are neutralised — and the only links it emits are the host-built `references`, each at the title's first use, and each sentence's citation at its pinned commit line on the recorded provider host. A read with no stored walkthrough renders its `message` and console link, so a comment can still say how to request one.

```typescript
import { renderWalkthroughMarkdown } from "@proofline/sdk";

const read = await client.knowledge.getWalkthrough(reviewId);
console.log(renderWalkthroughMarkdown(read));
```

For a GitLab merge request, a member's token also needs `org:read` and either `setup:write` or `org:configure`. The browser session that approved the token must still be signed in and have current access to the merge request's project. An organization token restricted to repositories that include the project, or a service account key granted the project, needs only `reviews:read`. A member's token without the added scopes gets `RESOURCE_NOT_FOUND`, the same code as a missing review.

`client.getWalkthrough({ path: { org_id, review_id } })` reads the same walkthrough through REST API v2 with `reviews:read` and the same GitLab access rules. Use it with a REST API token; an MCP OAuth credential cannot call it. If none is stored, `walkthrough` is `null` and the response has no `message`. A missing or inaccessible review rejects with a `ProoflineError` whose status is 404.

Writing a walkthrough is in private beta. To request access, an administrator of the organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta when the list is collapsed and chooses Request access for **PR automation** on GitHub.com and GitHub Enterprise Server or **Merge request automation** on GitLab.

## Read setup status

Call `client.readOrganizationStatus({ path: { org_id: organizationId } })` with an organization-wide `org:read` token. The response's `gaps` list contains the remaining setup gaps and the command for each.

Run `proofline init` with the [Proofline CLI](https://github.com/prooflinedev/cli) to sign in and check setup. Install the GitHub App for a GitHub organization, or connect a GitLab group and select its projects in the Proofline console. Follow the setup instructions to configure cloud trust.

## Group repeated findings

A review can record occurrences of the same finding in its code assessment and in one or more environment assessments. Use `groupReviewFindings` to display one row per supplied fingerprint and keep the original occurrences available for inspection.

```typescript
import { groupReviewFindings } from "@proofline/sdk";

const review = await client.getReview({
  path: { org_id: organizationId, review_id: reviewId },
});
const groups = groupReviewFindings(review);
for (const { fingerprint, occurrences } of groups) {
  console.log(fingerprint ?? "(no fingerprint)", occurrences.map(({ source }) => source));
}
```

The helper makes no requests. It keeps sources and findings in the order they first occur, with code findings before the environment assessments' own. It leaves out `review.investigation_findings`, which have no fingerprint. An absent, null, or empty fingerprint gives that occurrence its own group. Assessments and occurrences retain their recorded decisions and lifecycle states.

## Export findings as SARIF 2.1.0

`renderReviewSarif` projects a retained pull-request review into a read-only SARIF 2.1.0 report for GitHub Code Scanning and other SARIF viewers, matching `proofline findings --sarif` in `prooflinedev/cli`.

```typescript
import { renderReviewSarif } from "@proofline/sdk";

const review = await client.getReview({
  path: { org_id: organizationId, review_id: reviewId },
});
const sarif = renderReviewSarif(review, {
  requestedReviewId: reviewId,
  organizationId,
});
process.stdout.write(`${JSON.stringify(sarif, null, 2)}\n`);
```

A result emits a primary `locations` entry (and `relatedLocations` for additional distinct verified citations) only for a `repository_file` reference with `VERIFIED_REPOSITORY_READ` provenance, a valid repository-relative path and line region, and a `commit_sha` matching `review.head_commit_sha`. Mismatched, companion-repository, malformed, and unverified references stay in `properties.evidenceReferences` with their `locationStatus`. Running or incomplete reviews set `invocations[0].executionSuccessful` to `false` with `toolExecutionNotifications`, and non-pull-request reviews, missing head SHAs, or unsupported domains and severities are refused with `TypeError`.

## Fix context and re-verification

Fix context and re-verification (`getFixContext`, `requestReverification`, and `getReverification`) are in private beta. When the organization selected for the call is not admitted, the MCP tool result has `isError: true` with the MCP error code `PRIVATE_BETA_REQUIRED`, not an HTTP `403`.

To request access, an administrator of that organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta and chooses Request access for **Fixes**.

The four `client.fixes` methods check the following arguments before sending any HTTP request. If a check fails, the method rejects the promise with a `TypeError` that names the argument.

- `listOpenFindings(repository, pullRequestNumber)` takes a full path such as `owner/repo` or `group/subgroup/project` (up to 1,024 UTF-8 bytes). Separate at least two nonempty segments with `/`. Each segment can contain ASCII letters, digits, periods, underscores and hyphens. A segment cannot be `.` or `..`. Pass the GitHub pull request number or GitLab merge request IID (`12` for `!12`) as a positive safe integer.
- `getFixContext(findingId)` and `getReverification(requestId)` each take a UUID string.
- `requestReverification(args)` takes a review UUID string in `review_id`, an array of 1 to 20 distinct UUID strings in `finding_ids` and 40 hexadecimal digits in `commit_sha`. The optional `note` must contain 1 to 2,000 Unicode scalar values. The complete MCP request must also fit within 8,192 bytes.

```ts
const result = await client.fixes.requestReverification({
  review_id: reviewId,
  finding_ids: [findingId],
  commit_sha: pushedCommitSha,
  note: "Fixed the null case and added a regression test.",
});
if (result.isError) throw new Error("Re-verification was refused.");
```

The server checks that the commit is the live pushed head and that the findings belong to the specified review. Reads require `reviews:read`. Requesting re-verification also requires `reviews:request` and, on GitHub, write access to the repository or, on GitLab, the Developer role or higher on the project. Calls never retry. Results retain untrusted-text wrappers, availability, assessment gaps, and `isError`. `PENDING` and `NOT_VERIFIED` do not establish a fix, and a tool request never records a human disposition.

## Coding-agent sessions

`startApprovedAgentSession` hands a pull request finding to a Cursor Cloud Agents or Devin session only after a person approves the exact prompt. It reads the finding's agent-session prompt, picks the connection, and calls `approve` with the text the vendor would receive, its digest, the pinned pull request and commit, and the connection with its billing account, when the server labels one. Only `true` starts the session, and the start names that prompt's digest, so the session sends what the person saw.

```typescript
const result = await client.startApprovedAgentSession(
  { path: { org_id: organizationId, finding_id: findingId } },
  {
    vendor: "DEVIN",
    approve: async ({ untrustedText, target, connection }) => {
      console.log(`${connection.vendor} on ${target.repository_full_name}#${target.pull_request_number}`);
      if (connection.billing_account) console.log(`Billed to ${connection.billing_account}`);
      console.log(untrustedText);
      return (await ask("Start this session? [y/N] ")) === "y";
    },
  },
);
if (result.status === "STARTED") console.log(result.session.id);
else console.error(result);
```

The result is `STARTED` with the session, `DECLINED` when `approve` returns anything but `true`, `UNAVAILABLE` with the server's reason, `NO_CONNECTION` when no listed connection matches, or `CONNECTION_REQUIRED` with the candidates when more than one does. The helper never chooses among connections: pass `connectionId` or `vendor` to select one. Only the approved path sends a request that starts anything, and that request is made once, as each start can create another session, up to three per finding at one commit. A thrown `approve` starts nothing. The preview is frozen, the prompt text is untrusted finding data with protected values withheld, and starting requires a personal token, live GitHub write access to the repository, and admission to the Fixes private beta. Without that admission, the API returns 403 `private_beta_required`.

## Contributing and development

The repository bundles its public API contract in `openapi.public.json`. New public operations generate typed methods on `ProoflineClient` from their OpenAPI operation IDs. To regenerate the client and verify changes locally, run `pnpm install --frozen-lockfile`, `pnpm generate`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, and `pnpm test`.

## Publishing

GitHub Actions runs checks on pull requests and `main`. The `Release` workflow builds checked artifacts without publishing credentials. Run it on `main` with `publish=false` to verify the release path. A `vX.Y.Z` tag matching the package version, or a `main`-branch dispatch with `publish=true`, publishes after the `npm` environment approves the job. Release commits must belong to `main`.

Publishing uses GitHub OIDC and the repository's `release.yml` trusted publisher, so no registry token is stored in GitHub. The package follows the bundled API major/minor version and cannot precede its patch version. SDK patch releases can update packaging and publishing independently.

## License

Licensed under the Apache License, Version 2.0.
