/**
 * Option B: Workstream as a worker type. One worker per type (`pull-request-worker`,
 * `issue-worker`, `project-worker`); each session of it is one workstream, and the phase lives in
 * session state. Nesting: a parent's phase work files a task on the parent session's board whose
 * run is a new session of the child's worker.
 */
import type { GateCtx, WorkSpec } from "./gates.ts";
import { makeWorld, type Board, type Session, type Task, type UserId } from "./kernel.ts";
import { MACHINES, type MEnv, type MState } from "./per-type-machines.ts";
import { workBoard } from "./runtime.ts";
import type { Handle, OptionPoc, View } from "./scenario.ts";

export function optionB(): OptionPoc {
  const world = makeWorld();
  const inputs = new Map<string, GateCtx["input"]>();
  const links = new Map<string, Task>(); // child session id -> link task on parent board
  let inFlight = "not observed";

  const st = (s: Session) => s.state as unknown as MState;
  const children = (s: Session) =>
    s.board
      .list()
      .filter((t) => t.action?.kind === "run-child")
      .map((t) => {
        const c = world.sessions.all.get(t.run!.sessionId)!; // the owner reading their own sessions
        return { type: st(c).type, done: st(c).done };
      });
  const env = (s: Session): MEnv => ({
    ctx: { world, id: s.id, input: inputs.get(s.id)!, children: () => children(s) },
    file: (work) => fileWork(s, work),
    log: (l) => world.log.add(`  [${s.worker}] ${l}`)
  });

  function open(type: string, input: GateCtx["input"]): Session {
    const s = world.sessions.create(world.owner, `${type}-worker`);
    inputs.set(s.id, input);
    s.state = MACHINES[type]!.start(env(s)) as unknown as Record<string, unknown>;
    world.log.add(`  opened ${type} as a session of ${s.worker}`);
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

  return {
    letter: "B",
    name: "Workstream as a worker type",
    world,
    openProject: (title, objective) => {
      const s = open("project", { title, objective });
      return { id: s.id, type: "project" };
    },
    pump() {
      for (let round = 0; round < 50; round++) {
        let moved = false;
        const sessions = [...world.sessions.all.values()];
        for (const ev of world.gh.drain())
          for (const s of sessions)
            if (st(s).type === "pull-request" && !st(s).done) {
              const runningSlow = s.board.list().filter((t) => t.action?.kind === "rerun-flaky-e2e" && t.status === "in_progress");
              if (MACHINES["pull-request"]!.onEvent(st(s), ev.kind, env(s))) {
                moved = true;
                if (ev.kind === "new-review-comment" && runningSlow.length)
                  inFlight = `e2e rerun kept running (${runningSlow[0]!.status}); the board does not know phases, so nothing reacts to it`;
              }
            }
        for (const s of sessions) {
          while (MACHINES[st(s).type]!.step(st(s), env(s))) moved = true;
          if (workBoard(world, s.board, "fix/sidebar-width", s.worker)) moved = true;
          const link = links.get(s.id);
          if (link && st(s).done && link.status !== "completed") {
            const parent = [...world.sessions.all.values()].find((p) => p.board.tasks.has(link.id))!;
            parent.board.move(link.id, "in_progress");
            parent.board.move(link.id, "completed");
            moved = true;
          }
        }
        if (!moved) return;
      }
    },
    find: (type) => {
      const s = [...world.sessions.all.values()].find((x) => st(x).type === type);
      return s && { id: s.id, type };
    },
    view(h: Handle, reader: UserId): View | { denied: string } {
      const s = world.sessions.read(h.id, reader);
      if ("denied" in s) return s;
      return { type: st(s).type, phase: st(s).phase, done: st(s).done };
    },
    history: (h) => st(world.sessions.all.get(h.id)!).history,
    claimDone: (h) => {
      const s = world.sessions.all.get(h.id)!;
      return MACHINES[st(s).type]!.doneCheck(env(s));
    },
    linkTask: (h) => links.get(h.id),
    boards: (): Board[] => [...world.sessions.all.values()].map((s) => s.board),
    inFlight: () => inFlight,
    shape: () => ({
      newNouns: ["A worker per type (pull-request-worker, issue-worker, project-worker)"],
      frameworkChanges: [
        "None in orchestration: a worker flow per type, built on today's session board",
        "FIX-3168 (several sessions per teammate) to list a worker's workstream sessions"
      ],
      perTypeCode: "A hand-written phase machine per type, plus a worker flow per type",
      peerReadPath: "None: session state is private to its owner. A shared project needs a mirror (which is B-declared)",
      notes: []
    })
  };
}
