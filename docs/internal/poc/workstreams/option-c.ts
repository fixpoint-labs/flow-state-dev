/**
 * Option C: Typed tasks. A task can carry a type; its row holds the phase, gate results and
 * history. The session working the task (its run) drives it: it applies back-moves, runs the
 * current gate, advances the phase on the row, and files the phase's work on its own board.
 * Nesting: a phase's child is a typed task on the run session's board. The board refuses
 * `completed` on a typed task until the type's done check passes.
 */
import type { GateCtx, WorkSpec } from "./gates.ts";
import { makeWorld, newId, type Board, type Session, type Task, type UserId } from "./kernel.ts";
import { backMoveDeclared, doneDeclared, stepDeclared, workBoard, workFor } from "./runtime.ts";
import type { Handle, OptionPoc, View } from "./scenario.ts";
import { TYPES } from "./types.ts";

/** The fields C adds to a task row. */
interface Typed extends Task {
  type: string;
  phase: string;
  history: string[];
  gates: Record<string, string>;
  input: GateCtx["input"];
  asked?: string;
}

/** `publish`: also write FIX-1793's entry (type, phase, done) for every typed task, as B-declared does. */
export function optionC(opts: { publish?: boolean } = {}): OptionPoc {
  const world = makeWorld();
  const entryKey = new Map<string, string>();
  const publish = (t: Typed) => {
    if (!opts.publish) return;
    if (!entryKey.has(t.id)) entryKey.set(t.id, world.resources.key(world.project, world.owner, newId("ws")));
    world.resources.write(entryKey.get(t.id)!, world.owner, { title: t.goal, type: t.type, phase: t.phase, done: t.status === "completed" });
  };
  const home = world.sessions.create(world.owner, "coordinator"); // Jake's own board
  const boardOf = new Map<string, Board>(); // typed task id -> the board holding its row
  const notes: string[] = [
    "Found while building: the board's ordinary worker claimed a typed task as plain work and completed it. Typed tasks need their own claim path, so the generic worker must skip them"
  ];
  let inFlight = "not observed";

  const typed = (b: Board) => b.list().filter((t): t is Typed => typeof t.type === "string");
  const runOf = (t: Typed) => (t.run ? world.sessions.all.get(t.run.sessionId) : undefined);
  const ctx = (t: Typed): GateCtx => ({
    world,
    id: t.id,
    input: t.input,
    children: () => {
      const run = runOf(t);
      return run ? typed(run.board).map((c) => ({ type: c.type, done: c.status === "completed" })) : [];
    }
  });

  /** The framework change: the board checks a typed task's done before it may complete. */
  const guard = (task: Task) => {
    if (typeof task.type !== "string") return null;
    const r = doneDeclared(TYPES[task.type]!, ctx(task as Typed));
    return "pass" in r && r.pass ? null : `refused by the board: ${"why" in r ? r.why : `asks ${r.ask}`}`;
  };
  home.board.completeGuard = guard;

  function fileTyped(board: Board, goal: string, type: string, input: GateCtx["input"]): Typed {
    const first = TYPES[type]!.phases[0]!.name;
    const t = board.file({ goal, type, phase: first, history: [first], gates: {}, input }) as Typed;
    boardOf.set(t.id, board);
    world.log.add(`  filed typed task "${goal}" (type ${type}) on ${board.sessionId}'s board`);
    return t;
  }
  function fileWork(run: Session, work: WorkSpec[]) {
    for (const w of work) {
      if ("child" in w) fileTyped(run.board, w.goal, w.child.type, w.child.input);
      else run.board.file({ goal: w.goal, action: w.action });
    }
  }
  /** The run session working typed task `t`: one turn. */
  function drive(t: Typed, events: string[]): boolean {
    const board = boardOf.get(t.id)!;
    const decl = TYPES[t.type]!;
    let moved = false;
    if (t.status === "pending") {
      const run = world.sessions.create(world.owner, "agent");
      run.board.completeGuard = guard;
      board.move(t.id, "in_progress");
      t.run = { sessionId: run.id };
      fileWork(run, workFor(decl, t.phase, ctx(t), "entered"));
      moved = true;
    }
    if (t.status !== "in_progress") return moved;
    const run = runOf(t)!;
    for (const ev of events) {
      const to = backMoveDeclared(decl, t.phase, ev);
      if (!to) continue;
      if (ev === "new-review-comment" && run.board.list().some((x) => x.action?.kind === "rerun-flaky-e2e" && x.status === "in_progress"))
        inFlight = "e2e rerun kept running; the PR task's phase moved back on its row, its run's work board has no phases";
      t.phase = to;
      t.history.push(`<-${to}`);
      fileWork(run, workFor(decl, to, ctx(t), ev));
      moved = true;
    }
    for (let i = 0; i < 10; i++) {
      const step = stepDeclared(decl, t.phase, ctx(t));
      if (step.kind === "ask") {
        if (t.asked !== step.question) world.log.add(`  [run of "${t.goal}"] asks owner: ${step.question}`);
        t.asked = step.question;
        break;
      }
      if (step.kind === "wait") break;
      t.gates[step.from] = `passed: ${step.why}`;
      if (step.to === "DONE") {
        const refusal = board.move(t.id, "completed");
        if (refusal) throw new Error(refusal);
        t.history.push("DONE");
        moved = true;
        break;
      }
      t.phase = step.to;
      t.history.push(step.to);
      fileWork(run, step.work);
      moved = true;
    }
    if (workBoard(world, run.board, "fix/sidebar-width", "agent")) moved = true;
    if (moved) publish(t);
    return moved;
  }

  const allTyped = () => [...world.sessions.all.values()].flatMap((s) => typed(s.board));
  const find = (id: string) => allTyped().find((t) => t.id === id)!;

  return {
    letter: opts.publish ? "C+entry" : "C",
    name: opts.publish ? "Typed tasks, publishing an entry" : "Typed tasks",
    world,
    openProject: (title, objective) => ({ id: fileTyped(home.board, title, "project", { title, objective }).id, type: "project" }),
    pump() {
      for (let round = 0; round < 50; round++) {
        const events = world.gh.drain().map((e) => e.kind);
        let moved = false;
        for (const t of allTyped()) if (drive(t, t.type === "pull-request" ? events : [])) moved = true;
        if (!moved && events.length === 0) return;
      }
    },
    find: (type) => {
      const t = allTyped().find((x) => x.type === type);
      return t && { id: t.id, type };
    },
    view(h: Handle, reader: UserId): View | { denied: string } {
      if (opts.publish && reader !== world.owner) {
        const e = world.resources.read<{ type: string; phase: string; done: boolean }>(entryKey.get(h.id)!, reader);
        return "denied" in e ? e : { type: e.type, phase: e.phase, done: e.done };
      }
      const board = boardOf.get(h.id)!;
      const s = world.sessions.read(board.sessionId, reader); // the row lives on a session board
      if ("denied" in s) return { denied: `the task row is on ${s.denied}` };
      const t = find(h.id);
      return { type: t.type, phase: t.phase, done: t.status === "completed" };
    },
    history: (h) => find(h.id).history,
    claimDone(h) {
      // The agent working the task completes it; the board refuses until the done check passes.
      return boardOf.get(h.id)!.move(h.id, "completed");
    },
    linkTask: (h) => find(h.id), // the typed task is itself the parent's link
    boards: (): Board[] => [...world.sessions.all.values()].map((s) => s.board),
    inFlight: () => inFlight,
    shape: () => ({
      newNouns: ["None: a task may carry an optional type"],
      frameworkChanges: [
        "Task schema: optional type, phase, gate results, history",
        "The type runtime, run by the session working a typed task",
        "Board: refuse completed on a typed task until its done check passes (a guard the real board lacks)"
      ],
      perTypeCode: "One data declaration per type",
      peerReadPath: opts.publish
        ? "The entry resource the run publishes each turn (same mechanism and lag as B-declared)"
        : "None by default: rows live on private session boards. Needs a published entry, as B-declared does",
      notes
    })
  };
}
