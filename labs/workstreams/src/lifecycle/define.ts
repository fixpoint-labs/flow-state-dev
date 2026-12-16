/**
 * The lifecycle version, at the workflow level: a lifecycle is a list of phases. A phase does its
 * work (a worker's run; here a function), then its judge returns a verdict, and the lifecycle's
 * own code maps the verdict to the next step: `next()`, `back(phase, { maxRounds })`, `done()`,
 * `toPerson(question)`. Going back past the cap asks the person instead. Two verdicts are built in:
 * `wait` (nothing to decide yet; a later event or step judges again) and `ask` (the judge can't
 * decide; the person's answer is the verdict).
 *
 * Compared with the declared-type version (`../define-type.ts`): a gate there only passes or not,
 * and back-moves come only from outside events. Here a judge picks among named outcomes, a loop
 * back is a verdict, and every loop has a cap.
 */

/** Where a verdict sends the lifecycle. */
export type Step =
  | { to: "next" }
  | { to: "done" }
  | { to: "back"; phase: string; maxRounds: number }
  | { to: "ask"; question: string };

export const next = (): Step => ({ to: "next" });
export const done = (): Step => ({ to: "done" });
export const back = (phase: string, opts: { maxRounds: number }): Step => ({ to: "back", phase, maxRounds: opts.maxRounds });
export const toPerson = (question: string): Step => ({ to: "ask", question });

/** What a phase's work and judge see. */
export interface PhaseContext<TInput, TServices> {
  input: TInput;
  services: TServices;
  /** How many times this phase has run, counting this one. */
  round: number;
  /** Why the phase is running: `"entered"`, a verdict that sent it back, or an outside event. */
  reason: string;
  /** Child lifecycles this one opened, as their entries say. */
  children: readonly { lifecycle: string; title: string; phase: string; done: boolean }[];
}

export type Judgement = { verdict: string; reason: string };

/** A child lifecycle a phase opens. The host opens a session for it. */
export type Spawn = { lifecycle: string; title: string; input: unknown };

export interface Phase<TInput, TServices> {
  name: string;
  /** The phase's work: one run of its worker. Returns what it did. */
  work?: (ctx: PhaseContext<TInput, TServices>) => Promise<string> | string;
  /** Child lifecycles to open when the phase runs. */
  spawn?: (ctx: PhaseContext<TInput, TServices>) => Spawn[];
  /** No judge: the phase goes to the next one once its work is done. */
  judge?: (ctx: PhaseContext<TInput, TServices>) => Promise<Judgement> | Judgement;
  verdicts?: Record<string, Step>;
}

export interface Lifecycle<TInput = unknown, TServices = unknown> {
  name: string;
  /** Every phase works in one workspace (a feature's worktree), or each in its own. Recorded only, in the lab. */
  workspace: "shared" | "own";
  phases: readonly Phase<TInput, TServices>[];
  /** Outside events, mapped like verdicts. */
  on: Record<string, Step>;
}

export function phase<TInput, TServices>(name: string, spec: Omit<Phase<TInput, TServices>, "name"> = {}): Phase<TInput, TServices> {
  return { name, ...spec };
}

/** Check a lifecycle can run: phases, unique names, and every `back` aims at a declared phase. */
export function lifecycle<TInput, TServices = unknown>(decl: {
  name: string;
  workspace?: "shared" | "own";
  phases: Phase<TInput, TServices>[];
  on?: Record<string, Step>;
}): Lifecycle<TInput, TServices> {
  const names = decl.phases.map((p) => p.name);
  if (names.length === 0) throw new Error(`lifecycle "${decl.name}" has no phases`);
  if (new Set(names).size !== names.length) throw new Error(`lifecycle "${decl.name}" repeats a phase name`);
  const steps = [...decl.phases.flatMap((p) => Object.values(p.verdicts ?? {})), ...Object.values(decl.on ?? {})];
  for (const s of steps)
    if (s.to === "back" && !names.includes(s.phase)) throw new Error(`lifecycle "${decl.name}": back() to unknown phase "${s.phase}"`);
  return { name: decl.name, workspace: decl.workspace ?? "shared", phases: decl.phases, on: decl.on ?? {} };
}
