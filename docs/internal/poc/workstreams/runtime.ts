/**
 * Two small pieces every option uses:
 *
 * - `stepDeclared`, `backMoveDeclared`, `doneDeclared`: walk a declared type (types.ts). This is
 *   the "type runtime" that B-declared, C and D each need somewhere: in a flow (B-declared) or in
 *   the board (C, D). It is counted once and attributed to those three.
 * - `workBoard`: the agent working a session board, the way a task-board worker drains it today.
 *   Rerun-flaky-e2e is slow: it is claimed and left `in_progress` until `finishSlow`, so the
 *   scenario can send a workstream backward while a task is still running.
 */
import { GATES, WORK, type GateCtx, type GateResult, type WorkSpec } from "./gates.ts";
import { performAction, type Board, type World } from "./kernel.ts";
import type { TypeDecl } from "./types.ts";

export type Step =
  | { kind: "advance"; from: string; to: string | "DONE"; why: string; work: WorkSpec[] }
  | { kind: "wait"; why: string }
  | { kind: "ask"; question: string };

export function runGate(ref: string, ctx: GateCtx): GateResult {
  const results = ref.split("+").map((r) => GATES[r]!.run(ctx));
  // A failing check settles it before anyone is asked: don't bother the owner for a gate that can't pass yet.
  const fail = results.find((r) => "pass" in r && !r.pass);
  if (fail) return fail;
  const ask = results.find((r) => "ask" in r);
  return ask ?? { pass: true, why: results.map((r) => ("why" in r ? r.why : "")).join("; ") };
}

/** One step of a declared type at `phase`: wait, ask the owner, or advance (and the next phase's work). */
export function stepDeclared(decl: TypeDecl, phase: string, ctx: GateCtx): Step {
  const i = decl.phases.findIndex((p) => p.name === phase);
  const r = runGate(decl.phases[i]!.gate, ctx);
  if ("ask" in r) return { kind: "ask", question: r.ask };
  if (!r.pass) return { kind: "wait", why: r.why };
  const next = decl.phases[i + 1];
  if (!next) {
    // Last phase passed: done only if the done check also passes. Done is checked, never declared.
    const d = runGate(decl.done, ctx);
    if ("ask" in d) return { kind: "ask", question: d.ask };
    return d.pass ? { kind: "advance", from: phase, to: "DONE", why: d.why, work: [] } : { kind: "wait", why: `done check: ${d.why}` };
  }
  return { kind: "advance", from: phase, to: next.name, why: r.why, work: workFor(decl, next.name, ctx, "entered") };
}

export function workFor(decl: TypeDecl, phase: string, ctx: GateCtx, reason: string): WorkSpec[] {
  const w = decl.phases.find((p) => p.name === phase)?.work;
  return w ? WORK[w]!(ctx, reason) : [];
}

/** The phase an event sends a workstream back to, or null. Only backward (or a re-entry of the same phase). */
export function backMoveDeclared(decl: TypeDecl, phase: string, event: string): string | null {
  const rule = decl.back.find((b) => b.on === event);
  if (!rule) return null;
  const at = decl.phases.findIndex((p) => p.name === phase);
  const to = decl.phases.findIndex((p) => p.name === rule.to);
  return to <= at ? rule.to : null;
}

export function doneDeclared(decl: TypeDecl, ctx: GateCtx): GateResult {
  return runGate(decl.done, ctx);
}

export const slowTasks = new Set<string>();

/**
 * Claim and run every claimable task on `board`, as the board's worker would. `run-child` tasks
 * are left alone (they complete when their child is done). Returns how many tasks moved.
 */
export function workBoard(world: World, board: Board, branch: string, label: string): number {
  let moved = 0;
  for (const t of board.claimable()) {
    // A link to a child, or a typed task (C), is not plain work: its own driver claims it.
    if (t.action?.kind === "run-child" || typeof t.type === "string") continue;
    board.move(t.id, "in_progress");
    moved++;
    if (t.action?.kind === "rerun-flaky-e2e") {
      slowTasks.add(t.id);
      world.log.add(`  [${label}] task "${t.goal}" started (slow)`);
      continue;
    }
    const did = performAction(world.gh, t.action, branch);
    const refusal = board.move(t.id, "completed");
    world.log.add(`  [${label}] task "${t.goal}": ${did}${refusal ? ` (completion refused: ${refusal})` : ""}`);
  }
  return moved;
}

/** Finish every slow task on the given boards. */
export function finishSlow(world: World, boards: Board[]): void {
  for (const b of boards)
    for (const t of b.list())
      if (slowTasks.has(t.id) && t.status === "in_progress") {
        b.move(t.id, "completed");
        world.log.add(`  slow task "${t.goal}" finished`);
      }
}
