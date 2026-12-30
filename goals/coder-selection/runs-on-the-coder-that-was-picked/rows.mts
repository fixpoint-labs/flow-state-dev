/**
 * The closure's rows: which leg each belongs to, and where it is graded.
 *
 * A row is graded in one of two places. **Own rows** run on the closure's own
 * host (`legs/b.mts`, `legs/d.mts`) or its own Lab (`legs/c.mts`).
 * **Rolled-up rows** are a child's own goal signal, run again here as that
 * child's goal on the same commit: the row fails when the child's verdict names
 * its signal, and can't tell when the child printed no verdict. A row may be
 * both: it then needs its own assertions and the child's signal.
 */
import type { Tell } from "../../lib/index.mts";

export type LegName = "b" | "c" | "d";

/** What a leg's own rows are handed: the grade, the floor, a scratch folder and the evidence line. */
export interface LegContext {
  /** Grade one assertion of `row`: counted, and a failure tagged `<row>:` when `ok` is false. */
  check: (row: string, ok: boolean, what: string) => void;
  tell: Tell;
  dir: string;
  evidence: string[];
}
export type Leg = (context: LegContext) => Promise<void>;

/** A child goal the closure runs again, by a short name. */
export const CHILD_GOALS = {
  "own-coder": { path: "harness-manager/a-task-runs-on-its-own-coder/run.mts", env: {} },
  "shared-flow": { path: "devforce-lab/its-coder-is-the-shared-flow/run.mts", env: {} },
  "fits-its-flow": { path: "workforce/a-task-fits-its-flow/run.mts", env: {} },
} as const satisfies Record<string, { path: string; env: Record<string, string> }>;
export type ChildGoal = keyof typeof CHILD_GOALS;

/** One rolled-up signal: the child goal, and what a failure line of its verdict that is this signal's looks like. */
export interface RollUp {
  goal: ChildGoal;
  /** Matches a failure line of the child's verdict, its leading "- " stripped. */
  signal: RegExp;
  /** The child's own name for the signal, for the report. */
  named: string;
}

export interface RowSpec {
  leg: LegName;
  /** What the row proves, in a line. */
  proves: string;
  /** Graded by the closure's own leg module. */
  own: boolean;
  /** The child signals it rolls up. */
  rollUps: RollUp[];
}

const ownCoder = (named: string): RollUp => ({ goal: "own-coder", signal: new RegExp(`^${named}:`), named });
const sharedFlow = (...assertions: string[]): RollUp => ({ goal: "shared-flow", signal: new RegExp(`^b:(${assertions.join("|")})`), named: assertions.map((a) => `b:${a}`).join(", ") });
const fits = (leg: "discover" | "scripted"): RollUp => ({ goal: "fits-its-flow", signal: new RegExp(`^${leg}:`), named: leg });

/** The rows, in the order the spec's coverage matrix lists them. */
export const ROWS: Record<string, RowSpec> = {
  b3: { leg: "b", proves: "a claimed task keeps its coder when its worker's file names another: a line in its session, and a retry", own: false, rollUps: [ownCoder("Freeze")] },
  b4: { leg: "b", proves: "a retry runs the model its first claim froze", own: false, rollUps: [ownCoder("Default")] },
  b5: { leg: "b", proves: "review is frozen", own: false, rollUps: [ownCoder("Review")] },
  b6: { leg: "b", proves: "a retry after the default mode changed runs its frozen mode", own: false, rollUps: [ownCoder("Mode")] },
  b6s: { leg: "b", proves: "a steer runs its task's frozen mode, whatever the live default", own: true, rollUps: [] },
  b8: { leg: "b", proves: "a run from before the freeze starts a fresh session, and its door is refused by name", own: false, rollUps: [ownCoder("Resume")] },
  b9: { leg: "b", proves: "a plan session is only ever continued as a plan run", own: true, rollUps: [] },
  c1: { leg: "c", proves: "the DevTeam Lab's coders are the shared flow, each on its own agent", own: true, rollUps: [sharedFlow("ran-on-its-harness", "coder-flow-run", "\\w+:settled", "\\w+:setup")] },
  c2: { leg: "c", proves: "the DevTeam Lab's readiness and its coder take one list of harnesses", own: false, rollUps: [sharedFlow("readiness-equals-coder", "hire-refused")] },
  c3: { leg: "c", proves: "the DevTeam Lab's two modes; a mode that isn't registered, or lacks what it needs, is refused", own: true, rollUps: [ownCoder("Mode"), ownCoder("Refused")] },
  d1: { leg: "d", proves: "a task runs on the coder it is assigned to, and can't carry an agent or a plan setting", own: false, rollUps: [ownCoder("Coder"), ownCoder("Refused")] },
  d3: { leg: "d", proves: "a model the coder's agent doesn't list is refused at filing; one that can't be checked at the claim is refused by name, and the default runs", own: true, rollUps: [ownCoder("Model")] },
  d4: { leg: "d", proves: "a coder on a read-only agent only plans", own: false, rollUps: [ownCoder("Plan")] },
  d5: { leg: "d", proves: "a plan run that wrote fails by name", own: false, rollUps: [ownCoder("Postcheck")] },
  d6: { leg: "d", proves: "a task's input is what its flow declares, on every write path", own: true, rollUps: [fits("scripted")] },
  d7: { leg: "d", proves: "only registered modes, with what they need, at filing, update and claim", own: false, rollUps: [ownCoder("Mode"), ownCoder("Mode update"), fits("scripted")] },
  d10: { leg: "d", proves: "a task stored under an earlier shape is refused at its claim", own: false, rollUps: [ownCoder("Outdated")] },
  d11: { leg: "d", proves: "a row that changed under its declaration is filled again at claim", own: false, rollUps: [fits("scripted")] },
  d12: { leg: "d", proves: "two edits of one row end with one checked result", own: false, rollUps: [fits("scripted")] },
  d13: { leg: "d", proves: "a filer finds out what a task takes before it files", own: false, rollUps: [fits("discover")] },
};
