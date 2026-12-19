/**
 * Option D: Phased boards. A board may hold a phase set (a declared type's phases), an active
 * phase and gate results. Each task names its phase and is claimable only while that phase is
 * active. A phase closes when its tasks are done and its gate passes; then the next opens and the
 * session files its work there. A back-move makes an earlier phase active again and adds tasks to
 * it. Nesting: a task on a phased board runs a child session whose own board is phased.
 */
import type { GateCtx, WorkSpec } from "./gates.ts";
import { makeWorld, newId, type Board, type Session, type Task, type UserId } from "./kernel.ts";
import { backMoveDeclared, doneDeclared, runGate, workBoard, workFor } from "./runtime.ts";
import type { Handle, OptionPoc, View } from "./scenario.ts";
import { TYPES, type TypeDecl } from "./types.ts";

/** The fields D adds to a board. */
interface Phased {
  decl: TypeDecl;
  active: string;
  done: boolean;
  history: string[];
  gates: Record<string, string>;
  input: GateCtx["input"];
  asked?: string;
}

/** `publish`: also write FIX-1793's entry (type, phase, done) for every phased board, as B-declared does. */
export function optionD(opts: { publish?: boolean } = {}): OptionPoc {
  const world = makeWorld();
  const entryKey = new Map<string, string>();
  const publish = (s: Session) => {
    if (!opts.publish) return;
    const p = phased.get(s.id)!;
    if (!entryKey.has(s.id)) entryKey.set(s.id, world.resources.key(world.project, world.owner, newId("ws")));
    world.resources.write(entryKey.get(s.id)!, world.owner, { title: p.input.title, type: p.decl.type, phase: p.active, done: p.done });
  };
  const home = world.sessions.create(world.owner, "coordinator");
  const phased = new Map<string, Phased>(); // session id -> its board's phases
  const notes: string[] = [
    "Found while building: with the page's Project and Issue phases, the child's task was filed into the phase that planned it (planned, fixing). The phase then closed on its gate (child filed) and the task, now in an inactive phase, never ran. D needs the type to say which phase work runs in (`into`), and a child link holds its phase open until the child is done"
  ];
  let inFlight = "not observed";
  let rootLink: Task;

  const ctx = (s: Session): GateCtx => ({
    world,
    id: s.id,
    input: phased.get(s.id)!.input,
    children: () =>
      s.board
        .list()
        .filter((t) => t.action?.kind === "run-child")
        .map((t) => ({ type: String(t.childType), done: !!t.run && !!phased.get(t.run.sessionId)?.done }))
  });

  /** Board rule: a task whose run is a phased session completes only once that board is done. */
  const guard = (task: Task) => {
    const child = task.run && phased.get(task.run.sessionId);
    if (!child || child.done) return null;
    const r = doneDeclared(child.decl, ctx(world.sessions.all.get(task.run!.sessionId)!));
    return "pass" in r && r.pass ? null : `refused by the board: its run's board is not done (${"why" in r ? r.why : `asks ${r.ask}`})`;
  };
  home.board.completeGuard = guard;

  function startPhased(type: string, input: GateCtx["input"]): Session {
    const s = world.sessions.create(world.owner, "agent");
    const decl = TYPES[type]!;
    const first = decl.phases[0]!.name;
    phased.set(s.id, { decl, active: first, done: false, history: [first], gates: {}, input });
    s.board.completeGuard = guard;
    // The real board's claim, narrowed: a task of another phase waits.
    s.board.claimFilter = (t) => t.phase === undefined || t.phase === phased.get(s.id)!.active;
    fileWork(s, decl.phases[0]!.into ?? first, workFor(decl, first, ctx(s), "entered"));
    world.log.add(`  started a session whose board is phased as ${type}`);
    return s;
  }
  function fileWork(s: Session, phase: string, work: WorkSpec[]) {
    for (const w of work) {
      if ("child" in w) s.board.file({ goal: w.goal, phase, action: { kind: "run-child" }, childType: w.child.type, childInput: w.child.input });
      else s.board.file({ goal: w.goal, phase, action: w.action });
    }
  }
  /** One turn of a phased session. */
  function turn(s: Session, events: string[]): boolean {
    const p = phased.get(s.id)!;
    if (p.done) return false;
    let moved = false;
    for (const ev of events) {
      const to = backMoveDeclared(p.decl, p.active, ev);
      if (!to) continue;
      const running = s.board.list().filter((t) => t.status === "in_progress" && t.phase !== to && t.action?.kind !== "run-child");
      if (ev === "new-review-comment" && running.length)
        inFlight = `"${running[0]!.goal}" (phase ${running[0]!.phase}) kept running: the real transition table has no in_progress -> held, so a reopened phase can only let it finish or cancel it. It finished, and counted toward ${running[0]!.phase} closing later`;
      p.active = to;
      p.history.push(`<-${to}`);
      fileWork(s, to, workFor(p.decl, to, ctx(s), ev));
      moved = true;
    }
    // Start child sessions for link tasks in the active phase.
    for (const t of s.board.claimable())
      if (t.action?.kind === "run-child") {
        s.board.move(t.id, "in_progress");
        t.run = { sessionId: startPhased(String(t.childType), t.childInput as GateCtx["input"]).id };
        moved = true;
      }
    if (workBoard(world, s.board, "fix/sidebar-width", "agent")) moved = true;
    for (let i = 0; i < 10 && !p.done; i++) {
      // D's rule: a phase closes when its tasks are done (a child link included) and its gate passes.
      const open = s.board.list().filter((t) => t.phase === p.active && t.status !== "completed" && t.status !== "cancelled");
      if (open.length) break; // the phase's own tasks first
      const r = runGate(p.decl.phases.find((x) => x.name === p.active)!.gate, ctx(s));
      if ("ask" in r) {
        if (p.asked !== r.ask) world.log.add(`  [phased board] asks owner: ${r.ask}`);
        p.asked = r.ask;
        break;
      }
      if (!r.pass) break;
      p.gates[p.active] = `passed: ${r.why}`;
      const idx = p.decl.phases.findIndex((x) => x.name === p.active);
      const next = p.decl.phases[idx + 1];
      if (!next) {
        const d = doneDeclared(p.decl, ctx(s));
        if (!("pass" in d) || !d.pass) break;
        p.done = true;
        p.history.push("DONE");
      } else {
        p.active = next.name;
        p.history.push(next.name);
        fileWork(s, next.into ?? next.name, workFor(p.decl, next.name, ctx(s), "entered"));
      }
      moved = true;
    }
    if (p.done) {
      // The run is over: the task that runs this session completes (the guard checks the board).
      const parent = [...world.sessions.all.values()].find((x) => x.board.list().some((t) => t.run?.sessionId === s.id))!;
      const link = parent.board.list().find((t) => t.run?.sessionId === s.id)!;
      const refusal = parent.board.move(link.id, "completed");
      if (refusal) throw new Error(refusal);
    }
    if (moved) publish(s);
    return moved;
  }

  const sessionFor = (type: string) => [...phased.entries()].find(([, p]) => p.decl.type === type)?.[0];

  return {
    letter: opts.publish ? "D+entry" : "D",
    name: opts.publish ? "Phased boards, publishing an entry" : "Phased boards",
    world,
    openProject(title, objective) {
      rootLink = home.board.file({ goal: title, action: { kind: "run-child" } });
      home.board.move(rootLink.id, "in_progress");
      const s = startPhased("project", { title, objective });
      rootLink.run = { sessionId: s.id };
      return { id: s.id, type: "project" };
    },
    pump() {
      for (let round = 0; round < 50; round++) {
        const events = world.gh.drain().map((e) => e.kind);
        let moved = false;
        for (const [id, p] of [...phased.entries()]) if (turn(world.sessions.all.get(id)!, p.decl.type === "pull-request" ? events : [])) moved = true;
        if (!moved && events.length === 0) return;
      }
    },
    find: (type) => {
      const id = sessionFor(type);
      return id ? { id, type } : undefined;
    },
    view(h: Handle, reader: UserId): View | { denied: string } {
      if (opts.publish && reader !== world.owner) {
        const e = world.resources.read<{ type: string; phase: string; done: boolean }>(entryKey.get(h.id)!, reader);
        return "denied" in e ? e : { type: e.type, phase: e.phase, done: e.done };
      }
      const s = world.sessions.read(h.id, reader);
      if ("denied" in s) return { denied: `the phases live on ${s.denied}` };
      const p = phased.get(h.id)!;
      return { type: p.decl.type, phase: p.active, done: p.done };
    },
    history: (h) => phased.get(h.id)!.history,
    claimDone(h) {
      // The agent in the session ends its run, which completes the task that runs it.
      const parent = [...world.sessions.all.values()].find((x) => x.board.list().some((t) => t.run?.sessionId === h.id))!;
      return parent.board.move(parent.board.list().find((t) => t.run?.sessionId === h.id)!.id, "completed");
    },
    linkTask: (h) => [...world.sessions.all.values()].flatMap((s) => s.board.list()).find((t) => t.run?.sessionId === h.id),
    boards: (): Board[] => [...world.sessions.all.values()].map((s) => s.board),
    inFlight: () => inFlight,
    shape: () => ({
      newNouns: ["None: a board may carry an optional phase set"],
      frameworkChanges: [
        "Board: optional phase set, active phase, gate results",
        "Task schema: optional phase; claim skips tasks of an inactive phase",
        "The type runtime, run by the board's session at each turn",
        "Board: a task whose run is a phased session completes only when that board's done check passes"
      ],
      perTypeCode: "One data declaration per type (a phase set)",
      peerReadPath: opts.publish
        ? "The entry resource the session publishes each turn (same mechanism and lag as B-declared)"
        : "None by default: phases live on private session boards. Needs a published entry, as B-declared does",
      notes
    })
  };
}
