// fallow-ignore-file unresolved-import
/**
 * Option B with declared types: one `workstream` worker runs any type declared as data. Each
 * session is one workstream; the session decides, and publishes FIX-1793's entry each turn so
 * project members can read progress.
 *
 * Adding a type is this declaration and nothing else. No orchestration change.
 */
import { prMerged, readyAndReviewed, remoteBranchAndPr, requiredChecksGreen, threadsResolved, type PrInput } from "./gates";

export const pullRequest = defineWorkstreamType<PrInput>({
  type: "pull-request",
  phases: [
    { name: "pushed", gate: { check: remoteBranchAndPr }, work: ({ branch }) => [{ goal: `Push ${branch} and open a draft PR` }] },
    { name: "in-review", gate: { check: readyAndReviewed }, work: () => [{ goal: "Mark ready and request review" }] },
    { name: "feedback", gate: { check: threadsResolved }, work: (input, { openThreads }) => openThreads.map((t) => ({ goal: `Answer thread ${t}` })) },
    { name: "ci", gate: { check: requiredChecksGreen }, work: (_input, { reason }) => (reason === "checks-failed" ? [{ goal: "Fix the failing check" }] : []) },
    { name: "merged", gate: { check: prMerged } }
  ],
  done: { check: prMerged },
  back: [
    { on: "github:new-review-comment", to: "feedback" },
    { on: "github:checks-failed", to: "ci" }
  ]
});

// One worker for every type. Its flow holds the type runtime (about 30 lines in the POC).
export const team = workforce({
  workers: [workstreamWorker({ types: [pullRequest /*, issue, feature, project, release */] })]
});

// Opening one is FIX-1883's openWorkstream, with a type:
//   await ctx.fns.projects.openWorkstream({ project: "sidebar", lead: "workstream",
//     type: "pull-request", input: { repo: "fixpoint-labs/flow-state-dev", branch: "fix/sidebar-width" } });
//
// What project members read, FIX-1793's entry with three fields added (proposed):
//   workstreams/sidebar/~jake/ws-7 → { title, lead, sessionId, status: "ci", type: "pull-request", phase: "ci", done: false }

// Workforce's kit (`workforce`, from @flow-state-dev/workforce/kit, exists today) and the two proposed exports, declared here so
// this sketch needs no package dependency.
declare function workforce(config: unknown): unknown;
declare function defineWorkstreamType<TInput>(decl: unknown): unknown; // proposed
declare function workstreamWorker(options: { types: unknown[] }): unknown; // proposed
