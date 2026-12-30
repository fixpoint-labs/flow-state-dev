# pull-request-wait › it shows when the pull request was last checked

**Issue:** FIX-2901
**Outcome:** A user looking at a coding task that waits on its pull request can tell, without reloading, whether something checks GitHub for it, how often, and when it last did. A stopped poller shows as a time that keeps growing, then *late*; a follow nothing polls never reads as watched.
**Input:** workforce's subscriptions test host (`packages/workforce/test/subscriptions-harness.ts`) with polling on at the default 5-minute cadence, served on a bound port (`serve()`), and a fake GitHub provider whose poll answers the thread's events (none here): its first answer is new, every later one `unchanged`. A coding run for task `task-412` follows PR #412 as harness-manager's follower does. The run's clock is moved (`../../webhook-routing/polls-each-event-once-without-a-webhook/clock.mts`) a minute a beat, and each beat runs the app's own schedule tick through the scheduled dispatch endpoint. A real client (Node's `fetch` and `WebSocket`) watches the `routines` view with `watchView`, its poll off. A second host, with polling off, follows the same PR. Held-out: the task, PR and cadence are this run's; a correct implementation passes for any of them.
**Signal:**
- **(a)** two fires 5 minutes apart, the second answered `unchanged`; the watched answer's follow for `task-412` carries the second fire's time (within its minute) and `everyMinutes: 5`, delivered to the watch with no call of the run's own (the watch's re-read on a notice, its poll off).
- **(b)** a task nothing follows has no follow before and after a message wakes it, and its line reads *Not checked automatically: send a message to check now*; the task's follow, paused, reads *paused*.
- **(c)** with its poll record deleted, the follow reads *Not being checked*; on the host that never polls, *Not checked on a schedule*.
- **(d)** a fire whose fetch throws (`Bad credentials`) leaves the checked time at the last good answer.
- **(e)** `PullRequestCheckLine`, rendered by react-dom over happy-dom from (a)'s watched follows with the run's clock, reads *Checked 5 min ago · every 5 min*, then, with the clock moved to 11 minutes after the last answer and one of the line's own ticks, *Checked 11 min ago · every 5 min · late*, while the watch received no new answer.

**Anti-game:** (a) and (b)'s paused read come from what the watching client received, never the poll record or a helper's return. (c) and (d) read the view through a client. (e) asserts on rendered text and checks the watch received nothing while the line aged. Each graded list is floored with `tell.over`, so a read that saw nothing is CAN'T TELL.
**Model:** n/a (no generator or evaluator is on this path)
**Run:** `pnpm tsx goals/pull-request-wait/shows-last-check/run.mts` (about 25 seconds)
**Controls:**
- `GOAL_CONTROL=stamp-on-change` stamps the time only when an answer has events. Must FAIL **(a)** on the time.
- `GOAL_CONTROL=static-age` the line works its age out once, at mount. Must FAIL **(e)** on *late*.
- Today's `main` has none of the API this run imports (`followsOfTask`, `PullRequestCheckLine`, the view's `follow`), so it stops before grading; not run as a control.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-01 | e0ac4da7e | n/a | PASS | "a: fires 10:01, 10:06, the second unchanged; the watch heard checked 10:06:00 · every 5 through the watch alone (its poll off, nothing called it) · d: a failed fetch left checked at 10:06:00 · e: "Checked 5 min ago · every 5 min" → "Checked 11 min ago · every 5 min · late" with no new answer · b: unfollowed "Not checked automatically: send a message to check now" before and after a message; paused "Not checked automatically: paused. Send a message to check now" · c: poll record gone → "Not being checked: its scheduled check stopped" · c: never polls → "Not checked on a schedule"" |
| 2026-12-01 | e0ac4da7e | n/a | FAIL (expected) | `GOAL_CONTROL=stamp-on-change`: (a) "the watched follow's checked time is 2026-11-30T10:01:00.047Z, not the second fire's (2026-11-30T10:06:00.000Z)"; (e) with it, the line first read "Checked 10 min ago · every 5 min · late". |
| 2026-12-01 | e0ac4da7e | n/a | FAIL (expected) | `GOAL_CONTROL=static-age`: (e) "eleven minutes after the last answer the line reads "Checked 5 min ago · every 5 min", not late". Nothing else. |
