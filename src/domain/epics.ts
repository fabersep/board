import type { EpicChildSummary, EpicProgress } from "./types.js";

/**
 * Progress rules of a parent card (FR-09, AC-55).
 *
 * Completed tasks are counted against non-cancelled tasks; cancellations are counted
 * separately. No ratio is shown for zero non-cancelled tasks or an incomplete list.
 * Progress never closes a parent.
 */

export function summarizeEpicProgress(
  children: readonly EpicChildSummary[],
  listComplete: boolean,
): EpicProgress {
  const hasUnmapped = children.some((child) => child.stage === null);
  const cancelled = children.filter((child) => child.stage === "cancelled").length;
  const completed = children.filter((child) => child.stage === "done").length;
  const nonCancelled = children.length - cancelled;
  const complete = listComplete && !hasUnmapped;

  let summary: string | null = null;
  if (complete && nonCancelled > 0) {
    const cancelledPart =
      cancelled === 0 ? "" : ` with ${cancelled} ${cancelled === 1 ? "cancellation" : "cancellations"}`;
    summary = `${completed} of ${nonCancelled} completed${cancelledPart}`;
  }

  return {
    children,
    completed,
    nonCancelled,
    cancelled,
    listComplete: complete,
    summary,
  };
}
