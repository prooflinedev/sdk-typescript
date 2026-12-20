import type { VerifyConnectionBody } from "./operations.js";
import type { components } from "./schema.js";
import { ProoflineError } from "./transport.js";

type Schemas = components["schemas"];

export interface ConnectionVerificationOptions {
  /**
   * The UUID that identifies this proposal. Defaults to a new one. Pass the key
   * of an earlier outcome or error to read that proposal instead of making another.
   */
  idempotencyKey?: string;
}

/** A Google Cloud permission or population read that did not settle in the connection's favor. */
export type ConnectionGap =
  | ({ kind: "capability" } & Schemas["CapabilityReport"])
  | ({ kind: "population" } & Schemas["PopulationReport"]);

/**
 * - `VERIFIED`: the provider proved the recorded access.
 * - `REFUSED`: access was refused. An administrator of the cloud account repairs it.
 * - `EMPTY`: Google Cloud access holds, but the approved scope has nothing to read.
 * - `PENDING`: the verification settled nothing.
 * - `UNKNOWN`: the report has a state this SDK does not know, or contradicts itself.
 */
export type ConnectionVerdict =
  "VERIFIED" | "REFUSED" | "EMPTY" | "PENDING" | "UNKNOWN";

interface Requested {
  connectionId: string;
  provider: Schemas["VerificationProvider"];
  /** Repeat the same request with this key to read the same proposal. */
  idempotencyKey: string;
}

export type ConnectionVerification = Requested &
  (
    | {
        /** An administrator must approve at `approvalUrl`. Nothing was verified. */
        status: "APPROVAL_REQUIRED";
        approvalId: string;
        approvalUrl: string;
        approvalCategories: string[];
      }
    | {
        /** AWS only: the check was started and its verdict arrives later. */
        status: "WATCHING";
        generation: number;
        /** `FAST` ends within minutes. `SLOW` can run for fourteen days. */
        watch: Schemas["Watch"];
      }
    | {
        status: ConnectionVerdict;
        /** The provider's own state, such as `USABLE` or `FAILING`. */
        state: string;
        detail: string | null;
        /** What to repair, when the provider reports it. Always empty for Azure. */
        gaps: ConnectionGap[];
      }
  );

const GCP_VERDICTS: Record<Schemas["VerifyState"], ConnectionVerdict> = {
  USABLE: "VERIFIED",
  FAILING: "REFUSED",
  EMPTY: "EMPTY",
  PENDING: "PENDING",
};
const AZURE_VERDICTS: Record<Schemas["AzureVerifyState"], ConnectionVerdict> = {
  VERIFIED: "VERIFIED",
  REFUSED: "REFUSED",
  PENDING: "PENDING",
};

export async function requestVerification(
  send: (
    body: VerifyConnectionBody,
    idempotencyKey: string,
  ) => Promise<unknown>,
  body: VerifyConnectionBody,
  options: ConnectionVerificationOptions,
): Promise<ConnectionVerification> {
  const requested: Requested = {
    connectionId: body.connection_id,
    provider: body.provider,
    idempotencyKey: options.idempotencyKey ?? globalThis.crypto.randomUUID(),
  };
  try {
    return received(
      await send(
        {
          connection_id: requested.connectionId,
          provider: requested.provider,
        },
        requested.idempotencyKey,
      ),
      requested,
    );
  } catch (error) {
    if (!(error instanceof ProoflineError)) throw error;
    const problem = error.configurationProblem;
    if (problem?.type === "urn:proofline:api:v2:approval_required")
      return {
        ...requested,
        status: "APPROVAL_REQUIRED",
        approvalId: problem.approval_id,
        approvalUrl: problem.approval_url,
        approvalCategories: problem.approval_categories,
      };
    if (!unanswered(error)) throw error;
    throw new ProoflineError(
      error.status,
      error.type,
      error.detail,
      {
        ...(error.title === undefined ? {} : { title: error.title }),
        ...(error.code === undefined ? {} : { code: error.code }),
        idempotencyKey: requested.idempotencyKey,
      },
      { cause: error },
    );
  }
}

/** Whether the service may hold the proposal although its answer was lost. */
function unanswered(error: ProoflineError): boolean {
  return (
    error.status === 0 ||
    error.status >= 500 ||
    error.type === "urn:proofline:sdk:invalid-response"
  );
}

function received(
  value: unknown,
  requested: Requested,
): ConnectionVerification {
  if (!isObject(value)) throw malformed();
  const report = value.provider === "AWS" ? value : value.report;
  if (!isObject(report) || typeof report.connection_id !== "string")
    throw malformed();
  if (
    value.provider !== requested.provider ||
    report.connection_id.toLowerCase() !== requested.connectionId.toLowerCase()
  )
    throw invalid("the verification result names a different connection");
  if (requested.provider === "AWS") {
    const { verification_generation: generation, verification_watch: watch } =
      value;
    if (
      !Number.isSafeInteger(generation) ||
      (watch !== "FAST" && watch !== "SLOW")
    )
      throw malformed();
    return {
      ...requested,
      status: "WATCHING",
      generation: generation as number,
      watch,
    };
  }
  const { state, detail = null } = report;
  if (
    typeof state !== "string" ||
    (detail !== null && typeof detail !== "string")
  )
    throw malformed();
  if (requested.provider === "AZURE")
    return {
      ...requested,
      status: verdict(AZURE_VERDICTS, state),
      state,
      detail,
      gaps: [],
    };
  const capabilities = rows<Schemas["CapabilityReport"]>(report.capabilities, [
    "permission",
    "purpose",
    "outcome",
  ]);
  const population = rows<Schemas["PopulationReport"]>(report.population, [
    "resource",
    "outcome",
  ]);
  const gaps: ConnectionGap[] = [
    ...capabilities
      .filter(({ outcome }) => outcome !== "GRANTED")
      .map((row) => ({ kind: "capability" as const, ...row })),
    ...population
      .filter(({ outcome }) => outcome !== "OBSERVED")
      .map((row) => ({ kind: "population" as const, ...row })),
  ];
  const status = verdict(GCP_VERDICTS, state);
  // USABLE allows an empty read only beside one that found a member.
  const contradicted =
    status === "VERIFIED" &&
    (gaps.some((gap) => gap.kind === "capability" || gap.outcome !== "EMPTY") ||
      (population.length > 0 &&
        !population.some(({ outcome }) => outcome === "OBSERVED")));
  return {
    ...requested,
    status: contradicted ? "UNKNOWN" : status,
    state,
    detail,
    gaps,
  };
}

function verdict(
  verdicts: Record<string, ConnectionVerdict>,
  state: string,
): ConnectionVerdict {
  return Object.hasOwn(verdicts, state)
    ? (verdicts[state] ?? "UNKNOWN")
    : "UNKNOWN";
}

function rows<T>(value: unknown, fields: (keyof T & string)[]): T[] {
  if (
    !Array.isArray(value) ||
    !value.every(
      (row) =>
        isObject(row) &&
        fields.every((field) => typeof row[field] === "string"),
    )
  )
    throw malformed();
  return value as T[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function malformed(): ProoflineError {
  return invalid("the verification result is not the published document");
}

function invalid(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}
