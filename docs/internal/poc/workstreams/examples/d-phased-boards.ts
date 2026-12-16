// fallow-ignore-file unresolved-import
/**
 * Option D: a board may hold a phase set. Each task names its phase and is claimable only while
 * that phase is active. A phase closes when its tasks are done and its gate passes.
 *
 * The declaration is again the same shape, used as a phase set. One addition the POC forced:
 * `into`, the phase a piece of work runs in when an earlier phase plans it.
 */
import { taskBoard } from "@flow-state-dev/orchestration";
import { definePhaseSet } from "@flow-state-dev/orchestration/phases"; // proposed
import { prMerged, readyAndReviewed, remoteBranchAndPr, requiredChecksGreen, threadsResolved, type PrInput } from "./gates";

export const pullRequestPhases = definePhaseSet<PrInput>({
  name: "pull-request",
  phases: [
    { name: "pushed", gate: { check: remoteBranchAndPr } },
    { name: "in-review", gate: { check: readyAndReviewed } },
    { name: "feedback", gate: { check: threadsResolved } },
    { name: "ci", gate: { check: requiredChecksGreen } },
    { name: "merged", gate: { check: prMerged } }
  ],
  done: { check: prMerged },
  back: [
    { on: "github:new-review-comment", to: "feedback" },
    { on: "github:checks-failed", to: "ci" }
  ],
  // proposed: what happens to a later phase's running task when an earlier phase reopens.
  // The real status table has no in_progress -> held, so the only choices are these two.
  onReopen: "let-running-finish" // or "cancel-running"
});

export const prBoard = taskBoard({
  name: "pull-request-board",
  phases: pullRequestPhases, // proposed; a board without phases works as today
  workers: { agent: "agent" }
});

// Planning ahead is what D gives you that the others don't: file work for later phases now,
// and it waits on the board until its phase opens.
//   await ctx.fns.prBoard.add([
//     { goal: "Push fix/sidebar-width and open a draft PR", phase: "pushed" },
//     { goal: "Mark ready and request review",               phase: "in-review" },
//     { goal: "Rerun the flaky e2e if CI is red",            phase: "ci" },   // waits
//   ]);
//
// Nesting: a task on the Issue's phased board runs a session whose board is phased as
// pull-request. The Issue's phases have to say where that task runs:
//   { name: "fixing", gate: { check: childFiled }, work: filePr, into: "fixed" }
// Without `into`, the POC filed it into "fixing", the phase closed on its gate, and the task
// never ran.
