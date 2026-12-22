import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";

export interface ReverificationRequest extends McpTarget {
  review_id: string;
  finding_ids: string[];
  commit_sha: string;
  note?: string;
}

// Compare UUIDs by value across the four formats accepted by the MCP server.
function uuidKey(field: string, value: string): string {
  if (typeof value === "string") {
    if (/^[0-9a-f]{32}$/i.test(value)) return value.toLowerCase();
    const id =
      value.startsWith("{") && value.endsWith("}")
        ? value.slice(1, -1)
        : value.replace(/^urn:uuid:/i, "");
    if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      return id.replaceAll("-", "").toLowerCase();
  }
  throw new TypeError(`${field} must be a UUID string`);
}

/** Fix context and pushed-head verification. Tool refusals retain isError. */
export class FixesClient extends McpTools {
  /**
   * Lists a change's open findings.
   *
   * @param repository The full path, including any GitLab subgroups (`group/subgroup/project`).
   * @param pullRequestNumber The GitHub pull request number or the GitLab merge request IID, the number after `!`.
   */
  async listOpenFindings(
    repository: string,
    pullRequestNumber: number,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    // The allowed characters are ASCII, so length also counts UTF-8 bytes.
    if (
      typeof repository !== "string" ||
      repository.length > 1024 ||
      !repository.includes("/") ||
      repository
        .split("/")
        .some(
          (part) =>
            part === "." || part === ".." || !/^[a-zA-Z0-9._-]+$/.test(part),
        )
    )
      throw new TypeError(
        "repository must be a valid path like owner/repo or group/subgroup/project of at most 1024 bytes",
      );
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1)
      throw new TypeError("pullRequestNumber must be a positive safe integer");
    return this.call("list_open_findings", {
      repository,
      pull_request_number: pullRequestNumber,
      organization_id: options.organization_id,
    });
  }
  /**
   * Requires the **Fixes** private beta. Without access, the MCP tool returns
   * `isError: true` and the code `PRIVATE_BETA_REQUIRED`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **Fixes**.
   */
  async getFixContext(
    findingId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    uuidKey("findingId", findingId);
    return this.call("get_fix_context", {
      finding_id: findingId,
      organization_id: options.organization_id,
    });
  }
  /**
   * Requires the **Fixes** private beta. Without access, the MCP tool returns
   * `isError: true` and the code `PRIVATE_BETA_REQUIRED`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **Fixes**.
   */
  async requestReverification(
    args: ReverificationRequest,
  ): Promise<KnowledgeResult> {
    const request = { ...args };
    const { review_id, finding_ids, commit_sha, note } = request;
    uuidKey("review_id", review_id);
    if (
      !Array.isArray(finding_ids) ||
      finding_ids.length < 1 ||
      finding_ids.length > 20
    )
      throw new TypeError(
        "finding_ids must be an array of 1 to 20 UUID strings",
      );
    // Keep the validated list intact while the MCP handshake is in flight.
    request.finding_ids = [...finding_ids];
    const keys = new Set(
      request.finding_ids.map((id) => uuidKey("finding_ids", id)),
    );
    if (keys.size !== request.finding_ids.length)
      throw new TypeError("finding_ids must contain distinct UUIDs");
    if (typeof commit_sha !== "string" || !/^[0-9a-fA-F]{40}$/.test(commit_sha))
      throw new TypeError(
        "commit_sha must contain exactly 40 hexadecimal digits",
      );
    if (
      note !== undefined &&
      (typeof note !== "string" ||
        note.length === 0 ||
        Array.from(note).length > 2000 ||
        /[\uD800-\uDFFF]/u.test(note))
    )
      throw new TypeError("note must contain 1 to 2000 Unicode scalar values");
    return this.call("request_reverification", request);
  }
  /**
   * Requires the **Fixes** private beta. Without access, the MCP tool returns
   * `isError: true` and the code `PRIVATE_BETA_REQUIRED`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **Fixes**.
   */
  async getReverification(
    requestId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    uuidKey("requestId", requestId);
    return this.call("get_reverification", {
      request_id: requestId,
      organization_id: options.organization_id,
    });
  }
}
