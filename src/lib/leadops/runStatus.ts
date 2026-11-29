/**
 * How a run ended — one rule for the pulled and the pushed path (243).
 *
 * ⚠️  `partial` IS NOT A FAILURE. A run that lost one source of three still
 *     delivered two sources of leads, which is 218's rule and stays true.
 *     It is not a success either: the owner's acceptance case S3 #123 is
 *     "a partial run shows partial success, not 'all successful'", and a
 *     run list that says "Finished" over a dead source is how nobody
 *     notices the key expired.
 */
export type SettledRunStatus = "success" | "partial" | "failed";

export function settleRunStatus(input: {
  /** Distinct sources the run asked for. */
  requested: number;
  /**
   * Sources that produced nothing usable: the pull threw, the source went
   * away or was switched off after queueing, or every signal it returned
   * was refused.
   */
  failedSources: number;
  /** Signals the run tried to write, across every source. */
  attempted: number;
  /** Signals the database refused, as distinct from ones it already knew. */
  refused: number;
}): SettledRunStatus {
  const everySourceFailed = input.requested > 0 && input.failedSources >= input.requested;
  const everySignalRefused = input.attempted > 0 && input.refused === input.attempted;
  if (everySourceFailed || everySignalRefused) return "failed";
  if (input.failedSources > 0) return "partial";
  return "success";
}

export function isSettledRunStatus(status: string): status is SettledRunStatus {
  return status === "success" || status === "partial" || status === "failed";
}

/** The words a person sees for a settled run. */
export function settledRunLabel(status: SettledRunStatus, failed: number, of: number): string {
  if (status === "failed") return "Every source failed";
  if (status === "partial") {
    return `Partly successful: ${failed} of ${of} source${of === 1 ? "" : "s"} failed`;
  }
  return "Finished";
}
