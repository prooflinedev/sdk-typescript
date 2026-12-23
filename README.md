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

Use the registered host and full repository path, including any subgroups. The token needs `reviews:read` and access to the repository.

```typescript
const repository = await client.resolveSourceRepository({
  path: { org_id: organizationId },
  query: {
    provider: "gitlab",
    host: "gitlab.com",
    full_name: "group/subgroup/project",
  },
});
```

A provider object ID can replace `full_name` on the same host. For later requests, use the returned Proofline `repository_id`, which also resolves on its own within the organization.

## Errors and refusals

A refused request throws `ProoflineError` with the server problem's `status`, `type`, `title` and `detail`. When the repository's setup prevents a review from starting, the error also carries `refusal`, whose `reason` names the setting to change, such as `NO_LINKED_ENVIRONMENT` or `ENVIRONMENT_NOT_READY`, and `repositoryName`. A refusal that does not match the public contract keeps its status, `title` and `detail` with the type `urn:proofline:sdk:invalid-response` and no `refusal`.

A `402` means Proofline couldn't fund the review or rerun. No review started. The error has `status`, `type` and `detail`, with no `refusal`. An active [hosted trial](https://proofline.sh/help/billing/#check-the-hosted-trial) can cover an eligible pull request or merge request review even when the shared credit balance is zero.

- For hosted reviews, check the author's plan and [add organization credits](https://proofline.sh/help/billing/#buy-credits) if needed. The author's seat must allow spending those credits.
- For pull request and merge request code reviews on the Free tier, [configure your organization's own provider API key](https://proofline.sh/help/review-models/#configure-provider-access). Check the repository's effective review model, including any override. It must use your organization's active key. A Proofline-hosted override still needs hosted funding. If your organization requires zero retention, you can't use your own key. Your provider bills you for model usage.
- For a pull request or merge request review that uses your key, check whether the author has a paid plan or a workspace plan includes the review. In either case, Proofline charges credits for verification VM time. Otherwise, Proofline records that time without spending a trial slot or organization credits.
- If a hosted environment check ran out of funding, restore hosted credits for that check before retrying. Changing the code review model alone won't cover it.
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

## Paginating reviews

`client.iterReviews` yields individual reviews and follows page cursors automatically. When you start iterating, the SDK checks these inputs and throws a `TypeError` before the first HTTP request if any are invalid.

- Set `path.org_id` to the organization's UUID.
- To filter by repository or environment, pass its UUID as `query.repository` or `query.environment`.
- To resume, pass the previous page's `next_cursor` unchanged as `query.cursor`. It must be a nonempty string without whitespace or ASCII control characters.
- To set the page size, pass an integer from 1 to 100 as `query.limit`.
- To bound the iteration, pass `maxPages` (an integer from 1 to 1,000, default 100) or `maxItems` (an integer from 1 to 100,000, default 10,000) in the second argument. If more reviews remain at either bound, the SDK throws a `ProoflineError` with type `urn:proofline:sdk:pagination-limit`.

The SDK omits `query.repository`, `query.environment`, `query.cursor` and `query.limit` when their values are `null` or `undefined`.

## Waiting for a review

When `waitForReview` returns `TIMED_OUT`, the SDK has stopped waiting. The reason gives the configured timeout in milliseconds and the last status the SDK observed, or says it received no review. With `timeoutMs: 0`, the SDK makes no request. The review may have finished since the last read.

`client.waitForReview(organizationId, reviewId, { timeoutMs })` polls one review until it settles or `timeoutMs` (default 20 minutes) passes, and returns its `status`, `review`, `gaps` and `reason`. It does not check which commit the review read. `outcome.review?.head_commit_sha` is the commit the review is pinned to; compare it with the head you hold before you accept the result. A patch review's head is a derived revision ID, so no commit matches it.

```typescript
const outcome = await client.waitForReview(organizationId, reviewId);
if (outcome.status !== "COMPLETED") console.error(outcome.status, outcome.reason);
else if (outcome.review?.head_commit_sha !== headCommitSha)
  console.error("the review is pinned to another head commit");
```

Compare with the head of the pull request or merge request, not the commit a CI job checks out:

- In a GitLab merge request pipeline on GitLab.com or a self-managed instance, use `CI_MERGE_REQUEST_SOURCE_BRANCH_SHA` when it is set, and `CI_COMMIT_SHA` otherwise. In a merged results pipeline `CI_COMMIT_SHA` is a merge commit that Proofline never reviewed, so no review matches it.
- In a GitHub Actions `pull_request` workflow, `GITHUB_SHA` is the merge commit. Use the pull request head, `github.event.pull_request.head.sha`.

## Recover a rerun whose response was lost

The SDK sends `rerunReview` once, because a repeated request can create another run. When it throws `ProoflineError` with status `0` or a `5xx` status, Proofline may still have recorded the rerun, so do not send it again. Note the highest run number in the pull request's history before the request. After a lost response, `findRerunCandidates` reads that history again and lists the reruns newer than that number that review the same head and base commits.

```typescript
const path = { org_id: orgId, repository, pull_request_number: pullRequestNumber };
const original = await client.getReview({ path: { org_id: orgId, review_id: reviewId } });
const before = await client.listPullRequestReviews({ path });
const afterRunNumber = Math.max(0, ...before.items.map((run) => run.run_number ?? 0));
const { head_commit_sha: headCommitSha, base_commit_sha: baseCommitSha } = original;
if (!headCommitSha || !baseCommitSha) throw new Error("the original review lacks a head or base commit");
// The stable GitHub user id of the person who sent the rerun; leave it unset for an organization token.
const githubUserId = process.env.GITHUB_USER_ID!;
try {
  const rerun = await client.rerunReview({ path: { org_id: orgId, review_id: original.id } });
  console.log("rerun", rerun.review_id, rerun.run_number);
} catch (error) {
  // A refusal created nothing; only a lost response needs the search.
  if (!(error instanceof ProoflineError) || (error.status !== 0 && error.status < 500)) throw error;
  const { candidates, truncated, nextCursor } = await client.findRerunCandidates(
    { path },
    { afterRunNumber, headCommitSha, baseCommitSha, githubUserId },
  );
  console.log("request unconfirmed", candidates.map((run) => run.reviewId));
  if (truncated) console.log("more history available", nextCursor);
}
```

Each candidate's `requester` is `matching` when the run names `githubUserId` and `unrecorded` when the run names no requester. Leave `githubUserId` out for an organization token; a run that then names a requester is someone else's and is not listed. A candidate is never a confirmation: only the rerun's own response names its review. When `truncated` is `true`, repeat the call with `query.cursor` set to `nextCursor`, because more candidates can follow. Invalid input raises a `TypeError` before any request. A page or a run read that does not match the contract raises `ProoflineError` with type `urn:proofline:sdk:invalid-response`; a server refusal of either read propagates unchanged. The [SDK guide](https://proofline.sh/docs/sdks/reviews/#recover-a-rerun-whose-response-was-lost) explains what the candidates establish.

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

Protocol and HTTP errors throw `ProoflineError`. The SDK still exposes wiki and plan methods for compatibility and marks them `@deprecated` in favor of `askCodebase` and `getArchitectureDocument`, but the hosted server returns JSON-RPC `-32602` (`Unknown tool`) for those calls. The SDK throws `ProoflineError` with type `urn:proofline:sdk:mcp` instead of returning a result with `isError`.

## Read a walkthrough

With `reviews:read`, pass a review UUID to `client.knowledge.getWalkthrough(reviewId, { organization_id })`. It rejects with a `TypeError` for an invalid ID before sending a request. Reading a stored walkthrough needs no private beta admission and never requests one. If none is stored, `walkthrough` is `null` and `message` explains how to request one. `provider` (`github` or `gitlab`) and `provider_host`, such as `github.com` or an Enterprise Server or GitLab host, name where the change lives; build provider links and wording from both. `provider_host` is `null` when the server does not return it.

For a GitLab merge request, a member's token also needs `org:read` and either `setup:write` or `org:configure`. The browser session that approved the token must still be signed in and have current access to the merge request's project. An organization token restricted to repositories that include the project, or a service account key granted the project, needs only `reviews:read`. A member's token without the added scopes gets `RESOURCE_NOT_FOUND`, the same code as a missing review.

Writing a walkthrough is in private beta. To request access, an administrator of the organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta when the list is collapsed and chooses Request access for **PR automation** on GitHub.com and GitHub Enterprise Server or **Merge request automation** on GitLab.

## Read setup status

Call `client.readOrganizationStatus({ path: { org_id: organizationId } })` with an organization-wide `org:read` token. The response's `gaps` list contains the remaining setup gaps and the command for each.

Run `proofline init` with the [Proofline CLI](https://github.com/prooflinedev/cli) to sign in and check setup. Install the GitHub App for a GitHub organization, or connect a GitLab group and select its projects in the Proofline console. Follow the setup instructions to configure cloud trust.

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

## Contributing and development

The repository bundles its public API contract in `openapi.public.json`. New public operations generate typed methods on `ProoflineClient` from their OpenAPI operation IDs. To regenerate the client and verify changes locally, run `pnpm install --frozen-lockfile`, `pnpm generate`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, and `pnpm test`.

## Publishing

GitHub Actions runs checks on pull requests and `main`. The `Release` workflow builds checked artifacts without publishing credentials. Run it on `main` with `publish=false` to verify the release path. A `vX.Y.Z` tag matching the package version, or a `main`-branch dispatch with `publish=true`, publishes after the `npm` environment approves the job. Release commits must belong to `main`.

Publishing uses GitHub OIDC and the repository's `release.yml` trusted publisher, so no registry token is stored in GitHub. The package follows the bundled API major/minor version and cannot precede its patch version. SDK patch releases can update packaging and publishing independently.

## License

Licensed under the Apache License, Version 2.0.
