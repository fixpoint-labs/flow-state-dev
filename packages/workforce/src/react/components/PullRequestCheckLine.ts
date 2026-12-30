// FIX-2901.
/**
 * `PullRequestCheckLine` — whether anything checks a waiting task's pull
 * request, how often, and when it last did: *Checked 3 min ago · every 5 min*.
 *
 * The host passes the task's follows (`followsOfTask` over the `routines`
 * view it already watches, once per screen); the line's words are
 * `pullRequestCheck`'s. The age ticks on its own: the line draws itself again
 * every {@link PULL_REQUEST_CHECK_TICK_MS}, so it grows between answers and
 * reads *late* past two intervals with no new read. Only this line re-renders
 * on the tick.
 *
 * Draws one `<span>`, how it stands in `data-pull-request-check`; it publishes no
 * class name of its own, and takes the host's.
 */
import { createElement, useEffect, useState } from "react";
import type { ViewedRoutine } from "../../routines/listed-routine";
import { PULL_REQUEST_CHECK_TICK_MS, pullRequestCheck } from "../../routines/pull-request-check";

export type PullRequestCheckLineProps = {
  /** The task's follows, live or paused: `followsOfTask(routines, task.id)`. */
  readonly follows: readonly ViewedRoutine[];
  /** The clock the age is read on; `Date.now` by default. */
  readonly clock?: () => number;
  readonly className?: string;
};

export function PullRequestCheckLine({ follows, clock = Date.now, className }: PullRequestCheckLineProps) {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    setNow(clock());
    const timer = setInterval(() => setNow(clock()), PULL_REQUEST_CHECK_TICK_MS);
    return () => clearInterval(timer);
  }, [clock]);
  const check = pullRequestCheck(follows, now);
  return createElement("span", { "data-pull-request-check": check.status, ...(className === undefined ? {} : { className }) }, check.text);
}
