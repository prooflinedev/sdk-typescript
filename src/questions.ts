import type { AskCodebaseBody, AskCodebaseParameters } from "./operations.js";
import type { components } from "./schema.js";
import { ProoflineError, sleep, type Transport } from "./transport.js";

export type CodebaseQuestion = components["schemas"]["CodebaseQuestionResult"];

export interface CodebaseAnswerOptions {
  /** How long to wait for the answer. Defaults to 10 minutes. */
  timeoutMs?: number;
}

/**
 * How the wait ended. Only `ANSWERED` carries an answer.
 *
 * - `INCOMPLETE` and `FAILED`: the question ended without an answer.
 * - `TIMED_OUT`: the SDK stopped waiting. Asking again on the same UTC day returns the same question.
 * - `DAY_ENDED`: another repeat could cross 00:00 UTC, which would start and charge for a new question.
 * - `ENVIRONMENT_QUESTION`: the question is about an environment, which this operation does not investigate.
 */
export type CodebaseAnswerStatus =
  | "ANSWERED"
  | "INCOMPLETE"
  | "FAILED"
  | "TIMED_OUT"
  | "DAY_ENDED"
  | "ENVIRONMENT_QUESTION";

export interface CodebaseAnswerOutcome {
  status: CodebaseAnswerStatus;
  /** The last question state received, or null when there is none. */
  question: CodebaseQuestion | null;
  /** Why there is no answer. Null when the status is `ANSWERED`. */
  reason: string | null;
}

const DAY_MS = 86_400_000;
// The API guide asks for a minute between repeats.
const REPEAT_MS = 60_000;
// Room for the last repeat to reach the server before its day ends.
const DAY_END_MARGIN_MS = 30_000;
const STATUSES = new Set([
  "PENDING",
  "RUNNING",
  "ANSWERED",
  "INCOMPLETE",
  "FAILED",
]);

interface Reply {
  value: unknown;
  /** The server's clock when it replied, or this machine's without a Date header. */
  sentAt: number;
}

function invalid(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function codebaseQuestion(value: unknown): CodebaseQuestion {
  if (
    !record(value) ||
    typeof value.question_id !== "string" ||
    typeof value.commit_sha !== "string" ||
    typeof value.status !== "string" ||
    !STATUSES.has(value.status) ||
    typeof value.created_at !== "string" ||
    !Number.isFinite(Date.parse(value.created_at)) ||
    (value.status === "ANSWERED" && !record(value.answer))
  )
    throw invalid("the codebase question response is malformed");
  return value as CodebaseQuestion;
}

export async function askAndWait(
  transport: Transport,
  parameters: AskCodebaseParameters,
  body: AskCodebaseBody,
  options: CodebaseAnswerOptions,
): Promise<CodebaseAnswerOutcome> {
  const timeout = options.timeoutMs ?? 10 * 60_000;
  if (!Number.isFinite(timeout) || timeout < 0)
    throw new TypeError("timeoutMs must be finite and nonnegative");
  const deadline = performance.now() + timeout;
  // Any change to the text or commit asks a new question, so every repeat
  // sends what the caller passed first.
  const path = { ...parameters.path };
  const question = { ...body };
  let latest: CodebaseQuestion | null = null;
  let asked = false;
  const timedOut = (): CodebaseAnswerOutcome => ({
    status: "TIMED_OUT",
    question: latest,
    reason: `The SDK stopped waiting at the ${timeout} ms timeout. ${
      latest
        ? `The last observed question status was ${latest.status}.`
        : asked
          ? "It received no question, but the server may have recorded one."
          : "It asked no question."
    }`,
  });
  for (;;) {
    if (performance.now() >= deadline) return timedOut();
    asked = true;
    let reply: Reply;
    try {
      reply = await transport.request<Reply>(
        "POST",
        "/v2/orgs/{org_id}/codebase-questions",
        { path },
        deadline,
        question,
        (text, headers) => {
          const date = Date.parse(headers.get("Date") ?? "");
          return {
            value: JSON.parse(text),
            sentAt: Number.isFinite(date) ? date : Date.now(),
          };
        },
      );
    } catch (error) {
      if (
        error instanceof ProoflineError &&
        error.status === 0 &&
        (error.type === "urn:proofline:sdk:timeout" ||
          performance.now() >= deadline)
      )
        return timedOut();
      throw error;
    }
    const receivedAt = performance.now();
    if (record(reply.value) && reply.value.environment_question === true)
      return {
        status: "ENVIRONMENT_QUESTION",
        question: null,
        reason:
          typeof reply.value.detail === "string"
            ? reply.value.detail
            : "The question is about an environment.",
      };
    const current = codebaseQuestion(reply.value);
    if (
      latest !== null &&
      (current.question_id !== latest.question_id ||
        current.commit_sha !== latest.commit_sha)
    )
      throw invalid("a repeated codebase question returned another question");
    latest = current;
    if (current.status === "ANSWERED")
      return { status: "ANSWERED", question: current, reason: null };
    if (current.status === "INCOMPLETE" || current.status === "FAILED")
      return {
        status: current.status,
        question: current,
        reason:
          current.incomplete_reason ?? "The question ended without an answer.",
      };
    // Measured on the server's clock, so a wrong local clock cannot start a
    // second question.
    const dayEnd =
      (Math.floor(Date.parse(current.created_at) / DAY_MS) + 1) * DAY_MS;
    const lastRepeat = receivedAt + (dayEnd - reply.sentAt) - DAY_END_MARGIN_MS;
    if (performance.now() >= lastRepeat)
      return {
        status: "DAY_ENDED",
        question: current,
        reason:
          "The SDK stopped before 00:00 UTC, when repeating the question would start and charge for a new one.",
      };
    await sleep(
      Math.max(
        0,
        Math.min(
          REPEAT_MS,
          lastRepeat - performance.now(),
          deadline - performance.now(),
        ),
      ),
    );
  }
}
