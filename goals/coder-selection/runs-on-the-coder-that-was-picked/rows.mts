/**
 * The closure's rows: which leg each belongs to, and where it is graded.
 *
 * A row is graded in one of two places. **Host rows** run on the closure's own
 * host (`legs/b.mts`, `legs/d.mts`), and the Teammates rows of leg a the
 * closure owns run on its own lab (`legs/a.mts`). **Rolled-up rows** are a
 * child's own goal signal, run again here as that child's goal on the same
 * commit: the row fails when the child's verdict names its signal, and can't
 * tell when the child printed no verdict. A row may be both: it then needs
 * the host's assertions and the child's signal.
 */
import type { Tell } from "../../lib/index.mts";

export type LegName = "a" | "b" | "c" | "d";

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
  "code-with": { path: "teammates-lab/code-with-reaches-the-task/run.mts", env: {} },
  "shared-flow": { path: "shift-manager/its-coder-is-the-shared-flow/run.mts", env: {} },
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
const codeWith = (named: string): RollUp => ({ goal: "code-with", signal: new RegExp(`(^|· )${named}:`), named });
const sharedFlow = (...assertions: string[]): RollUp => ({ goal: "shared-flow", signal: new RegExp(`^b:(${assertions.join("|")})`), named: assertions.map((a) => `b:${a}`).join(", ") });
const fits = (leg: "discover" | "scripted"): RollUp => ({ goal: "fits-its-flow", signal: new RegExp(`^${leg}:`), named: leg });

/** The rows, in the order the spec's coverage matrix lists them. */
export const ROWS: Record<string, RowSpec> = {
  a1: { leg: "a", proves: "a pick of Codex and a model reaches the stored task, the run record and the run", own: false, rollUps: [codeWith("Pick")] },
  a2: { leg: "a", proves: "after a reload the pick is still the conversation's, on the server and in the composer", own: true, rollUps: [codeWith("Reload")] },
  a3: { leg: "a", proves: "with nobody picking, the app's one default decides the coder", own: true, rollUps: [] },
  a4: { leg: "a", proves: "naming another coder in words changes nothing", own: false, rollUps: [codeWith("Words")] },
  a5: { leg: "a", proves: "a routine's task runs on the conversation's pick", own: false, rollUps: [codeWith("No person")] },
  a6: { leg: "a", proves: "a pick the server won't store stores nothing", own: false, rollUps: [codeWith("Refused")] },
  a7: { leg: "a", proves: "a filer finds out what a task takes before it files", own: false, rollUps: [fits("discover")] },
  b1: { leg: "b", proves: "a task filed from a run, or below one, runs on that run's settings", own: true, rollUps: [ownCoder("Inherit"), codeWith("Delegated")] },
  b2: { leg: "b", proves: "a delegate's filing reads the conversation's current pick", own: false, rollUps: [codeWith("Filed task")] },
  b3: { leg: "b", proves: "a later pick reaches no claimed task: its steer, door line and retry", own: true, rollUps: [ownCoder("Freeze")] },
  b4: { leg: "b", proves: "a retry runs the model its first claim froze", own: false, rollUps: [ownCoder("Default")] },
  b5: { leg: "b", proves: "review is frozen, and never inherited", own: false, rollUps: [ownCoder("Review")] },
  b6: { leg: "b", proves: "a retry after the default mode changed runs its frozen mode", own: false, rollUps: [ownCoder("Mode")] },
  b6s: { leg: "b", proves: "a steer runs its task's frozen mode, whatever the live default", own: true, rollUps: [] },
  b7: { leg: "b", proves: "a new coder is a new task on a fresh session; the door takes no pick", own: true, rollUps: [] },
  b8: { leg: "b", proves: "a run from before the freeze starts a fresh session, and its door is refused by name", own: false, rollUps: [ownCoder("Resume")] },
  b9: { leg: "b", proves: "a plan session is only ever continued as a plan run", own: true, rollUps: [] },
  c1: { leg: "c", proves: "Shift Manager's coder is the shared flow, on its one default", own: false, rollUps: [sharedFlow("ran-on-default", "coder-flow-run", "\\w+:settled", "\\w+:setup")] },
  c2: { leg: "c", proves: "Shift Manager's readiness and its coder take one list of harnesses", own: false, rollUps: [sharedFlow("readiness-equals-coder", "hire-refused")] },
  c3: { leg: "c", proves: "a mode that isn't registered, or lacks what it needs, is refused; a stored legacy marker runs nothing", own: false, rollUps: [ownCoder("Mode"), ownCoder("Legacy write")] },
  d1: { leg: "d", proves: "a filer can't choose its coder or switch plan off", own: true, rollUps: [ownCoder("Plan")] },
  d2: { leg: "d", proves: "a locked worker runs only what its lock says: a person's assignment is the pick, a model's filing and a held move are refused", own: true, rollUps: [ownCoder("Lock")] },
  d3: { leg: "d", proves: "a model that can't be checked is refused by name, and the default runs", own: true, rollUps: [] },
  d4: { leg: "d", proves: "the plan setting and the harness agree", own: true, rollUps: [ownCoder("Plan")] },
  d5: { leg: "d", proves: "a plan run that wrote fails by name", own: false, rollUps: [ownCoder("Postcheck")] },
  d6: { leg: "d", proves: "a task's input is what its flow declares, on every write path", own: true, rollUps: [fits("scripted")] },
  d7: { leg: "d", proves: "only registered modes, with what they need, at filing, update and claim", own: false, rollUps: [ownCoder("Mode"), ownCoder("Mode lock"), ownCoder("Legacy write"), ownCoder("Mode update"), fits("scripted")] },
  d8: { leg: "d", proves: "a filing with no conversation behind it is refused by name", own: true, rollUps: [] },
  d9: { leg: "d", proves: "a no-pick filing lands on its worker and runs the kit's default; a person's assignment to a locked coder is the pick, a model's filing is refused", own: true, rollUps: [ownCoder("No-pick")] },
  d10: { leg: "d", proves: "run settings stored with no stamp are inert", own: true, rollUps: [ownCoder("Legacy")] },
  d11: { leg: "d", proves: "a row that changed under its declaration is filled again at claim", own: false, rollUps: [fits("scripted")] },
  d12: { leg: "d", proves: "two edits of one row end with one checked result", own: false, rollUps: [fits("scripted")] },
};
