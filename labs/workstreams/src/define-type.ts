/**
 * A workstream type, declared as data: its phases (each closed by a gate, each filing work when it
 * opens), a done check, and back-moves. `defineWorkstreamType` only checks the declaration; the
 * workstream flow (`workstream-flow.ts`) runs it.
 *
 * Gates are `check` (code decides), `judge` (an agent decides; here any function that must give a
 * reason) or `owner` (the workstream asks its owner, who answers through the flow's `answer`
 * action). A type gets its outside services (a GitHub client, say) through `GateContext.services`,
 * which the app passes when it builds the flow.
 */

/** What a gate or a phase's work sees. */
export interface GateContext<TInput, TServices> {
  input: TInput;
  services: TServices;
  /** This workstream's children, as their published entries say. */
  children: readonly { type: string; title: string; phase: string; done: boolean }[];
  /** Why the phase opened: `"entered"`, or the event that sent the workstream back to it. */
  reason: string;
}

export type GateResult = { pass: boolean; why: string };

export type Gate<TInput, TServices> =
  | { check: (ctx: GateContext<TInput, TServices>) => Promise<GateResult> | GateResult }
  | { judge: (ctx: GateContext<TInput, TServices>) => Promise<GateResult> | GateResult }
  | { owner: string };

/** One piece of work a phase files on the workstream's own task board when it opens. */
export type Work =
  | { goal: string; action: { kind: string; [key: string]: unknown } }
  | { goal: string; child: { type: string; title: string; input: unknown } };

export interface PhaseDecl<TInput, TServices> {
  name: string;
  gate: Gate<TInput, TServices>;
  todo?: (ctx: GateContext<TInput, TServices>) => Work[] | Promise<Work[]>;
}

export interface WorkstreamType<TInput = unknown, TServices = unknown> {
  type: string;
  phases: readonly PhaseDecl<TInput, TServices>[];
  /** Checked when the last phase's gate passes, and whenever an agent says it is done. Every gate must pass. */
  done: readonly Gate<TInput, TServices>[];
  /** An event sends the workstream back to `to`, only if it is at or past `to`. */
  back: readonly { on: string; to: string }[];
}

/**
 * Declare a workstream type. Throws on a declaration that can't run: no phases, a repeated phase
 * name, or a back-move to a phase that isn't declared.
 */
export function defineWorkstreamType<TInput, TServices = unknown>(
  decl: WorkstreamType<TInput, TServices>
): WorkstreamType<TInput, TServices> {
  if (decl.phases.length === 0) throw new Error(`workstream type "${decl.type}" has no phases`);
  const names = decl.phases.map((p) => p.name);
  if (new Set(names).size !== names.length) throw new Error(`workstream type "${decl.type}" repeats a phase name`);
  for (const b of decl.back)
    if (!names.includes(b.to)) throw new Error(`workstream type "${decl.type}": back-move on "${b.on}" goes to unknown phase "${b.to}"`);
  return decl;
}
