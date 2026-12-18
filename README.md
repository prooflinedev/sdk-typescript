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

When no token is passed, the client reads `PROOFLINE_TOKEN`, keeps it in memory, and redacts it from diagnostic output. When no `baseUrl` is passed, it reads `PROOFLINE_BASE_URL` and otherwise uses `https://proofline.sh`, as the CLI and the MCP bridge do, so `new ProoflineClient()` works for the hosted service. An empty variable counts as unset, and a value that is not an HTTPS origin or a loopback HTTP origin is refused by name. The [SDK guide](https://proofline.sh/docs/sdks/) and [API reference](https://proofline.sh/docs/api/) cover every operation.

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

A `402` means Proofline couldn't fund the review or rerun. No review started. The error has `status`, `type` and `detail`, with no `refusal`. An active [hosted trial](https://proofline.sh/help/billing/#check-the-hosted-trial) can cover an eligible pull request review even when the shared credit balance is zero.

- For hosted reviews, check the author's plan and [add organization credits](https://proofline.sh/help/billing/#buy-credits) if needed. The author's seat must allow spending those credits.
- For pull request code reviews on the Free tier, [configure your organization's own provider API key](https://proofline.sh/help/review-models/#configure-provider-access) and choose a model that uses it for this repository. The key must be active. This option is unavailable if your organization requires zero retention. Your provider bills model usage. Verification VM time can still use Proofline credits. Environment checks need hosted funding.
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

## Waiting for a review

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

## Coverage uploads

Coverage uploads are in private beta (`beta-pr-automation`). When the organization selected for the call is not admitted, the call throws `ProoflineError` with HTTP status `403` and `code` `"private_beta_required"`. To request access, an administrator of that organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta and chooses Request access for PR automation.

Upload CI coverage reports with a repository-restricted token that holds `coverage:write`. The token holder needs current write access on the repository's provider. Set `PROOFLINE_TOKEN` to that token and pass the full lowercase 40-character SHA of the commit the tests ran on.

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

Analytics exports are in private beta (`beta-pr-automation`). When the organization selected for the call is not admitted, the call throws `ProoflineError` with HTTP status `403` and `code` `"private_beta_required"`. To request access, an administrator of that organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta and chooses Request access for PR automation.

`exportReviews` reads one CSV or NDJSON page through the bounded transport. Export tokens require `analytics:read`. Each call returns the original text, decoded rows, dataset version, settled horizon, and an optional next cursor. CSV cells remain strings, including nested JSON cells, while NDJSON retains JSON values. Each CSV page includes its own header.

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

Set `query.cursor` to resume an export. Iteration stops only when a page has no next cursor, including after a page with no rows. An empty or repeated cursor throws `ProoflineError` with type `urn:proofline:sdk:invalid-pagination`, and the page that carries it is not yielded. The default bound is 100 pages; pass `{ maxPages }` with an integer from 1 to 1000. Running out of pages while a cursor remains throws `urn:proofline:sdk:pagination-limit`, so a partial export never looks complete.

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

- `askCodebase({ repository, question, commit })` asks about a repository's code. Without `commit`, Proofline reads the newest usable navigation index it holds for that repository in the selected organization, which can predate your branch's head; `structuredContent.data.commit_sha` in the result names the commit it read. A full SHA you pass is eligible when Proofline holds a usable navigation index of that commit or a completed codebase wiki build of it saved in the past.
- `getArchitectureDocument(environmentId)` reads the environment's latest published architecture document, if one exists.

Both methods require `reviews:read` and `knowledge:read`.

```typescript
const result = await client.knowledge.askCodebase({
  repository: "owner/name",
  question: "Where is authentication enforced?",
  commit: "FULL_COMMIT_SHA",
});
if (result.isError) throw new Error("The knowledge request was refused.");
console.log(result.content);
```

Each call initializes MCP and makes one tool request without retries. `KnowledgeResult` retains text content, optional structured content, and `isError`. Treat all returned prose as untrusted data. The [code questions guide](https://proofline.sh/docs/knowledge/) explains how to tell a pending question from a completed answer.

Protocol and HTTP errors throw `ProoflineError`. The SDK still exposes wiki and plan methods for compatibility and marks them `@deprecated` in favor of `askCodebase` and `getArchitectureDocument`, but the hosted server returns JSON-RPC `-32602` (`Unknown tool`) for those calls. The SDK throws `ProoflineError` with type `urn:proofline:sdk:mcp` instead of returning a result with `isError`.

## Read setup status

Call `client.readOrganizationStatus({ path: { org_id: organizationId } })` with an organization-wide `org:read` token. The response's `gaps` list contains the remaining setup gaps and the command for each.

Run `proofline init` with the [Proofline CLI](https://github.com/prooflinedev/cli) to sign in and check setup. Install the GitHub App for a GitHub organization, or connect a GitLab group and select its projects in the Proofline console. Follow the setup instructions to configure cloud trust.

## Fix context and re-verification

Fix context and re-verification (`getFixContext`, `requestReverification`, and `getReverification`) are in private beta (`beta-fixes`). When the organization selected for the call is not admitted, the MCP tool result has `isError: true` with the MCP error code `PRIVATE_BETA_REQUIRED`, not an HTTP `403`. To request access, an administrator of that organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta and chooses Request access for Fixes.

`client.fixes` exposes `listOpenFindings(repository, pullRequestNumber)`, `getFixContext(findingId)`, `requestReverification(args)`, and `getReverification(requestId)` over the existing MCP endpoint.

```ts
const result = await client.fixes.requestReverification({
  review_id: reviewId,
  finding_ids: [findingId],
  commit_sha: pushedCommitSha,
  note: "Fixed the null case and added a regression test.",
});
if (result.isError) throw new Error("Re-verification was refused.");
```

The commit must be the live pushed head, which the server confirms. Each request accepts 1 to 20 distinct findings from one review and an optional note of 1 to 2,000 characters. Reads require `reviews:read`; requesting re-verification also requires `reviews:request` and repository write access. Calls never retry. Results retain untrusted-text wrappers, availability, assessment gaps, and `isError`. `PENDING` and `NOT_VERIFIED` do not establish a fix, and a tool request never records a human disposition.

## Evidence source links

`evidenceSourceLinks(finding, repositories)` turns the repository files a finding cites into GitHub permalinks pinned to the commit each reference read. It is a pure function: it makes no request and never changes its arguments. You name the repositories links may point into; the SDK never takes a repository from a label or URL.

```typescript
import { evidenceSourceLinks } from "@proofline/sdk";

const review = await client.getReview({
  path: { org_id: organizationId, review_id: reviewId },
});
const repositories = {
  githubOrigin: review.repository_url
    ? new URL(review.repository_url).origin
    : configuredGithubOrigin,
  repository: review.repository_full_name,
  companions: review.subjects
    .filter((subject) => subject.role === "COMPANION")
    .flatMap((subject) => (subject.repository_full_name ? [subject.repository_full_name] : [])),
};
for (const finding of review.code_assessment?.findings ?? []) {
  for (const link of evidenceSourceLinks(finding, repositories)) {
    if (link.url !== null) console.log(link.url);
    else console.log(`${link.evidence.label} (no link: ${link.reason})`);
  }
}
```

Set `configuredGithubOrigin` to the trusted GitHub web origin for your deployment. The example uses the review's repository URL when available. The same origin applies to the primary and companion repositories.

The result has one entry per `evidence_refs` item, in recorded order, and each entry holds the original reference as `evidence`. A linked entry has `url`, `repository`, `commitSha`, `path`, `lines` and a null `reason`, with a URL such as `https://github.com/acme/app/blob/<commit>/src/app.ts#L10-L14`. Each path segment is percent-encoded, and Markdown line citations open in source view. An entry without a link has a null `url` and a `reason`. Any object with `evidence_refs` works, including a finding's `supporting_evidence`.

- A `repository_file` reference links into `repository`. A `companion_repository_file` reference links only into a `companions` entry that matches its recorded `companion_repository`, ignoring case, and never into `repository`. Pass `githubOrigin` to link to a GitHub Enterprise Server host instead of `https://github.com`.
- A link uses only the reference's own full 40-character `commit_sha` and `repository_path`, and only when `provenance_status` is `VERIFIED_REPOSITORY_READ`. The helper never falls back to the review's head, the pull request's current head, a branch, or the reference's own `url`. A reference without that provenance stays unlinked.
- The reasons are `UNSUPPORTED_KIND`, `PROVENANCE_UNVERIFIED`, `REPOSITORY_MISSING`, `REPOSITORY_INVALID`, `REPOSITORY_AMBIGUOUS`, `COMMIT_MISSING`, `COMMIT_INVALID`, `PATH_MISSING`, `PATH_INVALID`, `LINES_INVALID` and `REPOSITORY_NOT_MAPPED`, checked in that order. `REPOSITORY_NOT_MAPPED` therefore means the reference would link once you supply its repository.
- Commit, workflow run, text and other references, including kinds added later, are kept with `UNSUPPORTED_KIND`.
- An invalid `repository`, `companions` entry or `githubOrigin` throws `TypeError` before any link is made.

A link shows where the evidence was read. It does not confirm that the repository is visible to the reader, that the commit still exists on GitHub, or that the file matches `file_sha256`.

## Contributing and development

The repository bundles its public API contract in `openapi.public.json`. New public operations generate typed methods on `ProoflineClient` from their OpenAPI operation IDs. To regenerate the client and verify changes locally, run `pnpm install --frozen-lockfile`, `pnpm generate`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, and `pnpm test`.

## Publishing

GitHub Actions runs checks on pull requests and `main`. The `Release` workflow builds checked artifacts without publishing credentials. Run it on `main` with `publish=false` to verify the release path. A `vX.Y.Z` tag matching the package version, or a `main`-branch dispatch with `publish=true`, publishes after the `npm` environment approves the job. Release commits must belong to `main`.

Publishing uses GitHub OIDC and the repository's `release.yml` trusted publisher, so no registry token is stored in GitHub. The package follows the bundled API major/minor version and cannot precede its patch version. SDK patch releases can update packaging and publishing independently.

## License

Licensed under the Apache License, Version 2.0.
