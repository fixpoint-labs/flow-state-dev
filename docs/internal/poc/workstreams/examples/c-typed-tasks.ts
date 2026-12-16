// fallow-ignore-file unresolved-import
/**
 * Option C: a task carries a type. The row holds phase, gate results and history; the session
 * working the task drives it; the board refuses `completed` until the done check passes.
 *
 * The declaration is the same shape as B-declared's. What changes is where it attaches: to a task
 * when it is filed, and the board gains a type registry.
 */
import { taskBoard } from "@flow-state-dev/orchestration";
import { defineWorkstreamType } from "@flow-state-dev/orchestration/typed-tasks"; // proposed
import { prMerged, readyAndReviewed, remoteBranchAndPr, requiredChecksGreen, threadsResolved, type PrInput } from "./gates";

export const pullRequest = defineWorkstreamType<PrInput>({
  type: "pull-request",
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
  ]
});

export const board = taskBoard({
  name: "owner-board",
  mode: "delegation",
  types: [pullRequest], // proposed: the board knows the types, so it can guard completion
  workers: { agent: "agent" }
});

// Filing a typed task. Untyped tasks work exactly as today.
//   await ctx.fns.board.add([{ goal: "Land the sidebar PR", type: "pull-request",
//     input: { repo: "fixpoint-labs/flow-state-dev", branch: "fix/sidebar-width" } }]);
//
// The row the parent board holds (proposed fields marked):
//   { id, goal, status: "in_progress", run: { sessionId },
//     type: "pull-request", phase: "ci",                       // proposed
//     gates: { pushed: "passed", "in-review": "passed", feedback: "passed" }, // proposed
//     history: ["pushed", "in-review", "feedback", "ci", "<-ci"] }           // proposed
//
// An agent calling completeTask on it before merge gets:
//   refused by the board: not merged
//
// Found in the POC: the board's ordinary worker must skip typed rows, or it claims one
// as plain work and completes it.
