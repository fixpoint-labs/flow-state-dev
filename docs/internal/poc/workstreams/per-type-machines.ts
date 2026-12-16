/**
 * Hand-coded phase machines, one per type: what options A and B call for ("a driver flow per
 * type", "a worker per type"). They call the same gate checks and work as everyone else; what is
 * per type is the wiring: which phase follows which, which event moves which phase back, and what
 * "done" means. Adding a type means writing another of these.
 *
 * State is passed in, so A keeps it in a resource and B in session state.
 */
import { GATES, WORK, type GateCtx, type WorkSpec } from "./gates.ts";

export interface MState {
  type: string;
  phase: string;
  done: boolean;
  history: string[];
  asked?: string;
}
export interface MEnv {
  ctx: GateCtx;
  file: (work: WorkSpec[]) => void;
  log: (line: string) => void;
}
export interface Machine {
  start(env: MEnv): MState;
  onEvent(s: MState, event: string, env: MEnv): boolean;
  /** One step. Returns true if the state moved. */
  step(s: MState, env: MEnv): boolean;
  /** The done check, for an agent's "I'm done". */
  doneCheck(env: MEnv): string | null;
}

function gate(ref: string, env: MEnv, s: MState): boolean {
  const r = GATES[ref]!.run(env.ctx);
  if ("ask" in r) {
    if (s.asked !== r.ask) env.log(`  asks owner: ${r.ask}`);
    s.asked = r.ask;
    return false;
  }
  return r.pass;
}
const go = (s: MState, phase: string) => {
  s.phase = phase;
  s.history.push(phase);
};

export const pullRequestMachine: Machine = {
  start(env) {
    env.file(WORK["open-pr"]!(env.ctx, "entered"));
    return { type: "pull-request", phase: "pushed", done: false, history: ["pushed"] };
  },
  onEvent(s, event, env) {
    if (event === "new-review-comment" && (s.phase === "ci" || s.phase === "merged")) {
      s.phase = "feedback";
      s.history.push("<-feedback");
      env.file(WORK["answer-threads"]!(env.ctx, event));
      return true;
    }
    if (event === "checks-failed" && (s.phase === "ci" || s.phase === "merged")) {
      s.phase = "ci";
      s.history.push("<-ci");
      env.file(WORK["fix-ci"]!(env.ctx, event));
      return true;
    }
    return false;
  },
  step(s, env) {
    if (s.done) return false;
    switch (s.phase) {
      case "pushed":
        if (!gate("remote-branch-and-pr", env, s)) return false;
        go(s, "in-review");
        env.file(WORK["ask-review"]!(env.ctx, "entered"));
        return true;
      case "in-review":
        if (!gate("ready-and-reviewed", env, s)) return false;
        go(s, "feedback");
        env.file(WORK["answer-threads"]!(env.ctx, "entered"));
        return true;
      case "feedback":
        if (!gate("threads-resolved", env, s)) return false;
        go(s, "ci");
        return true;
      case "ci":
        if (!gate("required-checks-green", env, s)) return false;
        go(s, "merged");
        return true;
      case "merged":
        if (!gate("pr-merged", env, s)) return false;
        s.done = true;
        s.history.push("DONE");
        return true;
    }
    return false;
  },
  doneCheck(env) {
    const r = GATES["pr-merged"]!.run(env.ctx);
    return "pass" in r && r.pass ? null : `refused: ${"why" in r ? r.why : "asks owner"}`;
  }
};

export const issueMachine: Machine = {
  start: () => ({ type: "issue", phase: "triaged", done: false, history: ["triaged"] }),
  onEvent: () => false,
  step(s, env) {
    if (s.done) return false;
    switch (s.phase) {
      case "triaged":
        if (!gate("triaged", env, s)) return false;
        go(s, "understood");
        return true;
      case "understood":
        if (!gate("understood", env, s)) return false;
        go(s, "fixing");
        env.file(WORK["file-pr"]!(env.ctx, "entered"));
        return true;
      case "fixing":
        if (!gate("child-filed", env, s)) return false;
        go(s, "fixed");
        return true;
      case "fixed":
        if (!gate("children-done", env, s)) return false;
        go(s, "verified");
        return true;
      case "verified":
        if (!gate("fix-verified", env, s)) return false;
        s.done = true;
        s.history.push("DONE");
        return true;
    }
    return false;
  },
  doneCheck(env) {
    const r = GATES["fix-verified"]!.run(env.ctx);
    return "pass" in r && r.pass ? null : "refused: not verified";
  }
};

export const projectMachine: Machine = {
  start: () => ({ type: "project", phase: "objective-set", done: false, history: ["objective-set"] }),
  onEvent: () => false,
  step(s, env) {
    if (s.done) return false;
    switch (s.phase) {
      case "objective-set":
        if (!gate("objective-agreed", env, s)) return false;
        go(s, "planned");
        env.file(WORK["file-issue"]!(env.ctx, "entered"));
        return true;
      case "planned":
        if (!gate("child-filed", env, s)) return false;
        go(s, "running");
        return true;
      case "running":
        if (!gate("children-done", env, s)) return false;
        go(s, "objective-met");
        return true;
      case "objective-met":
        if (!gate("objective-met", env, s) || !gate("children-done", env, s)) return false;
        s.done = true;
        s.history.push("DONE");
        return true;
    }
    return false;
  },
  doneCheck(env) {
    const a = GATES["children-done"]!.run(env.ctx);
    const b = GATES["objective-met"]!.run(env.ctx);
    const ok = "pass" in a && a.pass && "pass" in b && b.pass;
    return ok ? null : "refused: children not done or objective not confirmed";
  }
};

export const MACHINES: Record<string, Machine> = {
  "pull-request": pullRequestMachine,
  issue: issueMachine,
  project: projectMachine
};
