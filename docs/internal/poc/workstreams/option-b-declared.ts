/**
 * Option B with declared types: one `workstream` worker flow runs any type declared as data
 * (types.ts). Each workstream is a session of it; the session decides (phase and gate results in
 * session state) and, at the end of each turn, publishes a report to FIX-1793's entry resource,
 * `workstreams/<project>/~<owner>/<id>`, which project members read.
 */
import type { GateCtx, WorkSpec } from "./gates.ts";
import { makeWorld, newId, type Board, type Session, type Task, type UserId } from "./kernel.ts";
import { backMoveDeclared, doneDeclared, stepDeclared, workBoard, workFor } from "./runtime.ts";
import type { Handle, OptionPoc, View } from "./scenario.ts";
import { TYPES } from "./types.ts";

interface WsState {
  type: string;
  phase: string;
  done: boolean;
  history: string[];
  asked?: string;
}
/** FIX-1793's entry, with three fields added: type, phase, done. `status` stays the owner's label. */
interface Entry {
  title: string;
  lead: string;
  sessionId: string;
  status: string;
  type: string;
  phase: string;
  done: boolean;
}

export function optionBDeclared(): OptionPoc {
  const world = makeWorld();
  const inputs = new Map<string, GateCtx["input"]>();
  const entryKey = new Map<string, string>();
  const links = new Map<string, Task>();
  const notes: string[] = [];
  let inFlight = "not observed";

  const st = (s: Session) => s.state as unknown as WsState;
  const ctx = (s: Session): GateCtx => ({
    world,
    id: s.id,
    input: inputs.get(s.id)!,
    children: () =>
      s.board
        .list()
        .filter((t) => t.action?.kind === "run-child")
        .map((t) => ({ type: st(world.sessions.all.get(t.run!.sessionId)!).type, done: st(world.sessions.all.get(t.run!.sessionId)!).done }))
  });
  const publish = (s: Session) => {
    const m = st(s);
    const entry: Entry = { title: inputs.get(s.id)!.title, lead: "workstream", sessionId: s.id, status: m.done ? "done" : m.phase, type: m.type, phase: m.phase, done: m.done };
    world.resources.write(entryKey.get(s.id)!, world.owner, entry);
  };

  function open(type: string, input: GateCtx["input"]): Session {
    const s = world.sessions.create(world.owner, "workstream");
    inputs.set(s.id, input);
    entryKey.set(s.id, world.resources.key(world.project, world.owner, newId("ws")));
    const first = TYPES[type]!.phases[0]!.name;
    s.state = { type, phase: first, done: false, history: [first] } satisfies WsState as unknown as Record<string, unknown>;
    fileWork(s, workFor(TYPES[type]!, first, ctx(s), "entered"));
    publish(s);
    world.log.add(`  opened ${type} as a session of the one workstream worker; entry ${entryKey.get(s.id)}`);
    return s;
  }
  function fileWork(s: Session, work: WorkSpec[]) {
    for (const w of work) {
      if ("child" in w) {
        const child = open(w.child.type, w.child.input);
        links.set(child.id, s.board.file({ goal: w.goal, action: { kind: "run-child" }, run: { sessionId: child.id } }));
      } else s.board.file({ goal: w.goal, action: w.action });
    }
  }
  /** One turn of the workstream flow: events, gates, work, then publish. */
  function turn(s: Session, events: string[]): boolean {
    const m = st(s);
    const decl = TYPES[m.type]!;
    let moved = false;
    for (const ev of events) {
      if (m.done) break;
      const to = backMoveDeclared(decl, m.phase, ev);
      if (to) {
        if (ev === "new-review-comment" && s.board.list().some((t) => t.action?.kind === "rerun-flaky-e2e" && t.status === "in_progress"))
          inFlight = "e2e rerun kept running; the session's board has no phases, so nothing reacts to it";
        m.phase = to;
        m.history.push(`<-${to}`);
        fileWork(s, workFor(decl, to, ctx(s), ev));
        moved = true;
      }
    }
    for (let i = 0; i < 10 && !m.done; i++) {
      const step = stepDeclared(decl, m.phase, ctx(s));
      if (step.kind === "ask") {
        if (m.asked !== step.question) world.log.add(`  [workstream] asks owner: ${step.question}`);
        m.asked = step.question;
        break;
      }
      if (step.kind === "wait") break;
      if (step.to === "DONE") {
        m.done = true;
        m.history.push("DONE");
      } else {
        m.phase = step.to;
        m.history.push(step.to);
        fileWork(s, step.work);
      }
      moved = true;
    }
    if (workBoard(world, s.board, "fix/sidebar-width", "workstream")) moved = true;
    const link = links.get(s.id);
    if (link && m.done && link.status !== "completed") {
      const parent = [...world.sessions.all.values()].find((p) => p.board.tasks.has(link.id))!;
      parent.board.move(link.id, "in_progress");
      parent.board.move(link.id, "completed");
      moved = true;
    }
    if (moved) publish(s);
    return moved;
  }

  return {
    letter: "B+",
    name: "B with declared types",
    world,
    openProject: (title, objective) => ({ id: open("project", { title, objective }).id, type: "project" }),
    pump() {
      for (let round = 0; round < 50; round++) {
        const events = world.gh.drain().map((e) => e.kind);
        let moved = false;
        for (const s of [...world.sessions.all.values()]) if (turn(s, st(s).type === "pull-request" ? events : [])) moved = true;
        if (!moved && events.length === 0) return;
      }
    },
    find: (type) => {
      const s = [...world.sessions.all.values()].find((x) => st(x).type === type);
      return s && { id: s.id, type };
    },
    view(h: Handle, reader: UserId): View | { denied: string } {
      if (reader === world.owner) {
        const m = st(world.sessions.all.get(h.id)!);
        return { type: m.type, phase: m.phase, done: m.done };
      }
      const e = world.resources.read<Entry>(entryKey.get(h.id)!, reader);
      return "denied" in e ? e : { type: e.type, phase: e.phase, done: e.done };
    },
    history: (h) => st(world.sessions.all.get(h.id)!).history,
    claimDone(h) {
      const s = world.sessions.all.get(h.id)!;
      const key = entryKey.get(s.id)!;
      // Probe: the entry is owner-writable, so an agent can write a false "done" to the report.
      const cur = world.resources.read<Entry>(key, world.owner) as Entry;
      if (world.resources.write(key, world.owner, { ...cur, status: "done", done: true }) === null) {
        notes.push(`A false done written to the entry ${key} was accepted; it lasts until the session's next publish overwrites it. The session's own state never moved`);
        publish(s);
      }
      // The session decides: its finish runs the type's done check.
      const r = doneDeclared(TYPES[st(s).type]!, ctx(s));
      return "pass" in r && r.pass ? null : `refused: ${"why" in r ? r.why : `asks ${r.ask}`}`;
    },
    linkTask: (h) => links.get(h.id),
    boards: (): Board[] => [...world.sessions.all.values()].map((s) => s.board),
    inFlight: () => inFlight,
    shape: () => ({
      newNouns: ["A declared workstream type (data: phases, gates, done, back-moves)"],
      frameworkChanges: [
        "One workstream worker flow that runs a declared type (the type runtime lives here)",
        "FIX-1793's entry gains type, phase, done; the session publishes it each turn",
        "FIX-3168 (several sessions per teammate) to list a worker's workstream sessions"
      ],
      perTypeCode: "One data declaration per type",
      peerReadPath: "The entry resource, a report the session publishes; it can lag the session",
      notes
    })
  };
}
