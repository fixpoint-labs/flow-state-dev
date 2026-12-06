/** What this run proves is `goal.md` beside this file. */
import { KITCHEN_SINK, loadFixture, runHarness } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const fixture = loadFixture<{ request: string; note: string }>(import.meta.url, "approval.json");

/**
 * What `harness.mts` saw driving kitchen-sink's flow router. The router needs the
 * app's `@/*` aliases, which resolve only with the app as cwd, so the harness
 * drives and this file grades.
 */
interface Observation {
  ok: boolean;
  reason?: string;
  suspended?: boolean;
  pendingBeforeResume?: number;
  resumeStatus?: number;
  completed?: boolean;
  streamText?: string;
  reloadRequestStatus?: string;
  pendingAfterResume?: number;
}

await goal("suspension › it completes via the resume endpoint", { model: "n/a", issue: "FIX-276" })
  .it("a request approved through the resume endpoint completes, and a re-fetched replay carries the resumed items", ({ check, equal, includes, evidence }) => {
    const r = runHarness<Observation>({
      app: KITCHEN_SINK,
      harness: new URL("./harness.mts", import.meta.url),
      env: {
        FSD_ENV: "dev",
        FSDEV_DEBUG_ENDPOINTS: "1",
        FSDEV_DEBUG_ALLOW_ANONYMOUS_LOCAL: "1",
        KS_GOAL_REQUEST: fixture.request,
        KS_GOAL_NOTE: fixture.note,
      },
      // The app's own runtime resolves the models it declares; keep its ladder.
      keepIntents: true,
    });
    if (!check("harness", r.ok === true, r.reason ?? "driver reported failure")) return;

    check("suspended", r.suspended === true, "dispatch did not reach suspended");
    check("pending-listed", (r.pendingBeforeResume ?? 0) >= 1, "no pending suspension was listed before resume");
    equal("resume-202", r.resumeStatus, 202, "the resume endpoint's status");
    check("completed", r.completed === true, "request did not reach completed after the resume endpoint call");

    // Anti-game: grade the bytes a reconnecting client receives, not the 202 or the status flag.
    const replay = (r.streamText ?? "").toLowerCase();
    includes("replay-request", replay, fixture.request.toLowerCase(), "the re-fetched stream replay");
    includes("replay-note", replay, fixture.note.toLowerCase(), "the re-fetched stream replay (a reconnecting DevTool would show a stale view)");
    includes("replay-completed", r.streamText, "request.completed", "the re-fetched stream replay");

    equal("reload-completed", r.reloadRequestStatus, "completed", "the request's status on reload");
    equal("reload-no-pending", r.pendingAfterResume, 0, "pending suspensions on reload");
    evidence(
      "resume endpoint completed the request (202 → completed), and a re-fetched stream replay carried the resumed result " +
        "(held-out request + note) with a request.completed event; reload shows completed and 0 pending suspensions",
    );
  })
  .run();
