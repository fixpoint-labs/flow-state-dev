/**
 * Option A: Resource plus a driver. The workstream is a resource,
 * `workstreams/<project>/~<owner>/<id>`, holding type, phase, history and done. A driver worker
 * per type (`pull-request-driver`, ...) reads it, steps it and writes it back; the work it files
 * runs on a driver session per workstream. Nesting: a link task on the parent's driver board names
 * the child's resource.
 */
import type { GateCtx, WorkSpec } from "./gates.ts";
import { makeWorld, newId, type Board, type Session, type Task, type UserId } from "./kernel.ts";
import { MACHINES, type MEnv, type MState } from "./per-type-machines.ts";
import { workBoard } from "./runtime.ts";
import type { Handle, OptionPoc, View } from "./scenario.ts";

interface Stream {
  key: string;
  driver: Session;
  input: GateCtx["input"];
  link?: Task;
}

export function optionA(): OptionPoc {
  const world = makeWorld();
  const streams = new Map<string, Stream>();
  const notes: string[] = [];
  let inFlight = "not observed";

  const read = (s: Stream) => world.resources.read<MState>(s.key, world.owner) as MState;
  const write = (s: Stream, m: MState) => {
    const refusal = world.resources.write(s.key, world.owner, m);
    if (refusal) throw new Error(refusal);
  };
  const children = (s: Stream) =>
    s.driver.board
      .list()
      .filter((t) => t.action?.kind === "run-child")
      .map((t) => {
        const c = read(streams.get(t.action!.kind === "run-child" ? t.action!.childRef! : "")!);
        return { type: c.type, done: c.done };
      });
  const env = (s: Stream): MEnv => ({
    ctx: { world, id: s.key, input: s.input, children: () => children(s) },
    file: (work) => fileWork(s, work),
    log: (l) => world.log.add(`  [${s.driver.worker}] ${l}`)
  });

  function open(type: string, input: GateCtx["input"]): Stream {
    const driver = world.sessions.create(world.owner, `${type}-driver`);
    const s: Stream = { key: world.resources.key(world.project, world.owner, newId("ws")), driver, input };
    streams.set(s.key, s);
    write(s, MACHINES[type]!.start(env(s)));
    world.log.add(`  opened ${type} as resource ${s.key}, driven by a ${driver.worker} session`);
    return s;
  }
  function fileWork(s: Stream, work: WorkSpec[]) {
    for (const w of work) {
      if ("child" in w) {
        const child = open(w.child.type, w.child.input);
        child.link = s.driver.board.file({
          goal: w.goal,
          action: { kind: "run-child", childRef: child.key },
          run: { sessionId: child.driver.id }
        });
      } else s.driver.board.file({ goal: w.goal, action: w.action });
    }
  }
  // Each driver step is read, change, write: the resource is the source of truth.
  function step(s: Stream, f: (m: MState) => boolean): boolean {
    const m = read(s);
    const moved = f(m);
    if (moved) write(s, m);
    return moved;
  }

  return {
    letter: "A",
    name: "Resource plus a driver",
    world,
    openProject: (title, objective) => ({ id: open("project", { title, objective }).key, type: "project" }),
    pump() {
      for (let round = 0; round < 50; round++) {
        let moved = false;
        const all = [...streams.values()];
        for (const ev of world.gh.drain())
          for (const s of all)
            if (read(s).type === "pull-request" && !read(s).done) {
              const slow = s.driver.board.list().find((t) => t.action?.kind === "rerun-flaky-e2e" && t.status === "in_progress");
              if (step(s, (m) => MACHINES["pull-request"]!.onEvent(m, ev.kind, env(s)))) {
                moved = true;
                if (ev.kind === "new-review-comment" && slow)
                  inFlight = "e2e rerun kept running; the driver's board has no phases, so nothing reacts to it";
              }
            }
        for (const s of all) {
          while (step(s, (m) => MACHINES[m.type]!.step(m, env(s)))) moved = true;
          if (workBoard(world, s.driver.board, "fix/sidebar-width", s.driver.worker)) moved = true;
          if (s.link && read(s).done && s.link.status !== "completed") {
            const parent = all.find((p) => p.driver.board.tasks.has(s.link!.id))!;
            parent.driver.board.move(s.link.id, "in_progress");
            parent.driver.board.move(s.link.id, "completed");
            moved = true;
          }
        }
        if (!moved) return;
      }
    },
    find: (type) => {
      const s = [...streams.values()].find((x) => read(x).type === type);
      return s && { id: s.key, type };
    },
    view(h: Handle, reader: UserId): View | { denied: string } {
      const m = world.resources.read<MState>(h.id, reader);
      if ("denied" in m) return m;
      return { type: m.type, phase: m.phase, done: m.done };
    },
    history: (h) => read(streams.get(h.id)!).history,
    claimDone(h) {
      const s = streams.get(h.id)!;
      // The probe: FIX-1793's rule is "the owner writes". An agent running as the owner, with any
      // resource write, can set done itself. Show it, then put the row back.
      const cur = read(s);
      const probe = world.resources.write(s.key, world.owner, { ...cur, done: true });
      if (probe === null) {
        notes.push(`A direct owner write of done:true to ${s.key} was accepted by the store; only the driver's own action checks`);
        write(s, cur);
      }
      // The guarded path: the driver's "finish" action runs the type's done check.
      return MACHINES[cur.type]!.doneCheck(env(s));
    },
    linkTask: (h) => streams.get(h.id)!.link,
    boards: (): Board[] => [...streams.values()].map((s) => s.driver.board),
    inFlight: () => inFlight,
    shape: () => ({
      newNouns: ["A driver worker per type", "A typed workstream resource (phase, history, done) beside FIX-1793's entry"],
      frameworkChanges: [
        "A write rule narrower than FIX-1793's owner-writes: only the driver may write phase and done",
        "A driver session per workstream for its work board (so A also carries B's sessions)"
      ],
      perTypeCode: "A hand-written phase machine per type, plus a driver flow per type",
      peerReadPath: "Direct: project members read the resource",
      notes
    })
  };
}
