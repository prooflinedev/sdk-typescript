import type { components } from "./schema.js";

type ReviewObservation = Pick<
  components["schemas"]["CustomerReviewDetail"],
  "open_items_observation"
>;

export enum CiFailureSummaryStatus {
  Unavailable = "UNAVAILABLE",
  Incomplete = "INCOMPLETE",
  Empty = "EMPTY",
  Observed = "OBSERVED",
}

export type CiFailureSummary =
  | {
      status: CiFailureSummaryStatus.Unavailable;
    }
  | {
      status:
        | CiFailureSummaryStatus.Incomplete
        | CiFailureSummaryStatus.Empty
        | CiFailureSummaryStatus.Observed;
      failures: readonly components["schemas"]["CiFailureLine"][];
      /** Diagnosed jobs omitted from the returned lines. */
      failuresOmitted: number;
      /** Failed run attempts whose diagnosis is queued or running. */
      runsPending: number;
      /** Failed run attempts whose diagnosis failed or was cancelled. */
      runsUnfinished: number;
      reviewedHeadSha: string | null;
      headState: components["schemas"]["OpenItemsHeadState"];
    };

/**
 * Summarizes failed CI jobs in the review's recorded observation, in diagnosis
 * order. Omitted jobs and pending or unfinished runs make the summary incomplete.
 * An empty summary leaves the overall CI result undetermined.
 */
export function getCiFailureSummary(
  review: ReviewObservation,
): CiFailureSummary {
  const observation = review.open_items_observation;
  if (observation == null) {
    return {
      status: CiFailureSummaryStatus.Unavailable,
    };
  }

  const {
    ci_failures: failures = [],
    ci_failures_omitted: failuresOmitted = 0,
    ci_runs_pending: runsPending = 0,
    ci_runs_unfinished: runsUnfinished = 0,
    reviewed_head_sha: reviewedHeadSha = null,
    head_state: headState,
  } = observation;

  return {
    status: getObservedSummaryStatus(
      failures.length,
      failuresOmitted,
      runsPending,
      runsUnfinished,
    ),
    failures,
    failuresOmitted,
    runsPending,
    runsUnfinished,
    reviewedHeadSha,
    headState,
  };
}

function getObservedSummaryStatus(
  failureCount: number,
  failuresOmitted: number,
  runsPending: number,
  runsUnfinished: number,
) {
  if (failuresOmitted > 0 || runsPending > 0 || runsUnfinished > 0) {
    return CiFailureSummaryStatus.Incomplete;
  }
  return failureCount === 0
    ? CiFailureSummaryStatus.Empty
    : CiFailureSummaryStatus.Observed;
}
