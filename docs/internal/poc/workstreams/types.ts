/**
 * The page's types declared as data: phases (each a gate and the work it files when it opens), a
 * done check, and back-moves. B-declared, C and D read these. A and B hand-code the same machines
 * per type (`per-type-machines.ts`), because that is what their designs call for.
 *
 * Adding a type is adding one entry here (plus any new gate or work function in gates.ts).
 */

export interface PhaseDecl {
  name: string;
  gate: string;
  work?: string;
  /**
   * Only D reads this: the phase the work belongs to, when it runs in a later phase than the one
   * that plans it. D needed it because a phase closes only when its tasks are done (see option-d).
   */
  into?: string;
}
export interface TypeDecl {
  type: string;
  phases: PhaseDecl[];
  done: string;
  /** `on` is an event kind; `to` is the phase it sends the workstream back to (only if past it). */
  back: { on: string; to: string }[];
}

export const PULL_REQUEST: TypeDecl = {
  type: "pull-request",
  phases: [
    { name: "pushed", gate: "remote-branch-and-pr", work: "open-pr" },
    { name: "in-review", gate: "ready-and-reviewed", work: "ask-review" },
    { name: "feedback", gate: "threads-resolved", work: "answer-threads" },
    { name: "ci", gate: "required-checks-green", work: "fix-ci" },
    { name: "merged", gate: "pr-merged" }
  ],
  done: "pr-merged",
  back: [
    { on: "new-review-comment", to: "feedback" },
    { on: "checks-failed", to: "ci" }
  ]
};

export const ISSUE: TypeDecl = {
  type: "issue",
  phases: [
    { name: "triaged", gate: "triaged" },
    { name: "understood", gate: "understood" },
    { name: "fixing", gate: "child-filed", work: "file-pr", into: "fixed" },
    { name: "fixed", gate: "children-done" },
    { name: "verified", gate: "fix-verified" }
  ],
  done: "fix-verified",
  back: []
};

export const PROJECT: TypeDecl = {
  type: "project",
  phases: [
    { name: "objective-set", gate: "objective-agreed" },
    { name: "planned", gate: "child-filed", work: "file-issue", into: "running" },
    { name: "running", gate: "children-done" },
    { name: "objective-met", gate: "objective-met" }
  ],
  // Done when every child is done AND the objective is met: both gates, checked at done time.
  done: "children-done+objective-met",
  back: []
};

export const TYPES: Record<string, TypeDecl> = { "pull-request": PULL_REQUEST, issue: ISSUE, project: PROJECT };
