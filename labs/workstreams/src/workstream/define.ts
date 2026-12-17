/**
 * A workstream as plain config. `phases` is an object: its key order is the phase order (string
 * keys keep insertion order; integer-like keys don't, so they're refused). Each phase names blocks,
 * not functions: `act` does the phase's work and `judge` returns a verdict. The flow is a router
 * over those blocks, so an act can be any block: a handler, a sequencer of its own, a generator,
 * a hook. `verdicts` maps a judge's verdict to where the workstream goes, as data.
 *
 * Built in: no judge means "next" once the act has run; a judge's `wait` ends the turn (a later
 * event judges again); `ask` puts the reason to the person, whose answer is the verdict.
 */
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";

/** What an act or judge block gets. */
export const phaseInputSchema = z.object({
  workstream: z.string(),
  phase: z.string(),
  /** The workstream's input: what it was opened with. */
  input: z.record(z.unknown()),
  /** How many times this phase has run, counting this one. */
  round: z.number(),
  /** Why it's running: "entered", the verdict that sent it here, or an event. */
  reason: z.string()
});
export type PhaseInput = z.infer<typeof phaseInputSchema>;

/** What an act block returns: a line for the history of what was done. */
export const actOutputSchema = z.string();

/** What a judge block returns. */
export const judgementSchema = z.object({ verdict: z.string(), reason: z.string() });
export type Judgement = z.infer<typeof judgementSchema>;

export type ActBlock = BlockDefinition<typeof phaseInputSchema, typeof actOutputSchema>;
export type JudgeBlock = BlockDefinition<typeof phaseInputSchema, typeof judgementSchema>;

/**
 * Where a verdict goes. `"next"` / `"done"`, or `{ to }` any phase, forward or back. A move to a
 * phase that has already run is a loop and needs `maxRounds`: past it, the person is asked.
 */
export type Go = "next" | "done" | { to: string; maxRounds?: number };

export interface PhaseConfig {
  act?: ActBlock;
  judge?: JudgeBlock;
  verdicts?: Record<string, Go>;
}

export interface WorkstreamConfig {
  name: string;
  phases: Record<string, PhaseConfig>;
  /** Outside events that move the workstream, mapped like verdicts. Others just judge again. */
  on?: Record<string, Go>;
  /**
   * Opened by an event instead of up front: which event, and the key that makes it one workstream
   * (a second event with the same key goes to the same workstream).
   */
  opensOn?: {
    event: string;
    key: (payload: Record<string, unknown>) => string;
    /** The title and input to open it with. */
    open: (payload: Record<string, unknown>) => { title: string; input: Record<string, unknown> };
  };
}

export interface Workstream extends WorkstreamConfig {
  order: string[];
}

/** Check the config: phases in a reliable order, and every target a real phase. */
export function defineWorkstream(config: WorkstreamConfig): Workstream {
  const order = Object.keys(config.phases);
  if (order.length === 0) throw new Error(`workstream "${config.name}" has no phases`);
  for (const name of order)
    if (/^\d+$/.test(name)) throw new Error(`workstream "${config.name}": phase "${name}" looks like a number, which breaks key order`);
  const check = (go: Go, from: number, where: string) => {
    if (typeof go !== "object") return;
    const to = order.indexOf(go.to);
    if (to < 0) throw new Error(`workstream "${config.name}": ${where} goes to unknown phase "${go.to}"`);
    // A loop (back, or from an event) has to say how many times it may go round.
    if (to <= from && go.maxRounds === undefined) throw new Error(`workstream "${config.name}": ${where} loops to "${go.to}" without maxRounds`);
  };
  order.forEach((name, i) => {
    for (const [verdict, go] of Object.entries(config.phases[name]!.verdicts ?? {})) check(go, i, `${name}'s "${verdict}"`);
  });
  for (const [event, go] of Object.entries(config.on ?? {})) check(go, order.length, `event "${event}"`);
  return { ...config, order };
}
