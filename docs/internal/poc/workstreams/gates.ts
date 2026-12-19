/**
 * Gate checks, the done checks and per-phase work, shared by every option so the five POCs differ
 * only in where the workstream lives and who moves it, never in what a gate decides.
 *
 * A gate is `check` (code reads the world), `judge` (an agent decides; a deterministic stub here
 * that must cite evidence) or `owner` (asks the owner; answered through `world.answers`).
 */
import type { FakeGitHub, TaskAction, World } from "./kernel.ts";

export type GateKind = "check" | "judge" | "owner";
export type GateResult = { pass: boolean; why: string } | { ask: string };

/** What a gate may look at. Each option supplies `children` from wherever it keeps them. */
export interface GateCtx {
  world: World;
  /** Stable id of this workstream, used to key owner questions. */
  id: string;
  /** The PR's branch, for a Pull request; the objective, for a Project. */
  input: { branch?: string; objective?: string; title: string };
  children: () => { type: string; done: boolean }[];
}

const pr = (gh: FakeGitHub, branch?: string) => (branch ? gh.prFor(branch) : undefined);

/** Stand-in for a model call: passes only when it can cite evidence. */
function judge(question: string, evidence: string | null): GateResult {
  return evidence ? { pass: true, why: `judge: ${question} (evidence: ${evidence})` } : { pass: false, why: `judge: ${question}: no evidence yet` };
}

function owner(ctx: GateCtx, question: string): GateResult {
  const key = `${ctx.id}:${question}`;
  const answer = ctx.world.answers.get(key);
  if (answer === undefined) return { ask: key };
  return { pass: answer, why: `owner ${answer ? "confirmed" : "declined"}: ${question}` };
}

export const GATES: Record<string, { kind: GateKind; run: (ctx: GateCtx) => GateResult }> = {
  // Pull request
  "remote-branch-and-pr": {
    kind: "check",
    run: ({ world, input }) => {
      const p = pr(world.gh, input.branch);
      return { pass: !!p && world.gh.branches.has(input.branch!), why: p ? `#${p.number} open` : "no PR yet" };
    }
  },
  "ready-and-reviewed": {
    kind: "check",
    run: ({ world, input }) => {
      const p = pr(world.gh, input.branch);
      const ok = !!p && !p.draft && p.reviewers.length > 0 && p.reviewed;
      return { pass: ok, why: ok ? "ready, reviewed" : "waiting for a review" };
    }
  },
  "threads-resolved": {
    kind: "check",
    run: ({ world, input }) => {
      const p = pr(world.gh, input.branch)!;
      const open = [...p.threads.values()].filter((t) => !t.resolved).length;
      return { pass: open === 0, why: `${open} open threads` };
    }
  },
  "required-checks-green": {
    kind: "check",
    run: ({ world, input }) => {
      const c = pr(world.gh, input.branch)!.checks;
      return { pass: c === "green", why: `checks ${c}` };
    }
  },
  "pr-merged": {
    kind: "check",
    run: ({ world, input }) => {
      const p = pr(world.gh, input.branch);
      return { pass: !!p?.merged, why: p?.merged ? "merged" : "not merged" };
    }
  },
  // Issue
  "triaged": { kind: "judge", run: ({ input }) => judge("is the problem clear and owned?", input.title) },
  "understood": { kind: "judge", run: ({ input }) => judge("is the cause written down?", `repro for "${input.title}"`) },
  "child-filed": {
    kind: "check",
    run: ({ children }) => ({ pass: children().length > 0, why: `${children().length} children filed` })
  },
  "children-done": {
    kind: "check",
    run: ({ children }) => {
      const c = children();
      const done = c.filter((x) => x.done).length;
      return { pass: c.length > 0 && done === c.length, why: `${done}/${c.length} children done` };
    }
  },
  "fix-verified": {
    kind: "judge",
    run: ({ children }) => judge("does the problem still happen?", children().length > 0 && children().every((c) => c.done) ? "linked PRs merged" : null)
  },
  // Project
  "objective-agreed": { kind: "owner", run: (ctx) => owner(ctx, "objective-agreed") },
  "objective-met": { kind: "owner", run: (ctx) => owner(ctx, "objective-met") }
};

/** One unit of work a phase files when it opens: an agent action, or a child workstream. */
export type WorkSpec =
  | { goal: string; action: TaskAction }
  | { goal: string; child: { type: string; title: string; input: GateCtx["input"] } };

/** Per-phase work, keyed by name. `reason` is why the phase (re)opened. */
export const WORK: Record<string, (ctx: GateCtx, reason: string) => WorkSpec[]> = {
  "open-pr": ({ input }) => [{ goal: "Push the branch and open a draft PR", action: { kind: "push-and-open-pr", branch: input.branch! } }],
  "ask-review": () => [{ goal: "Mark ready and request review", action: { kind: "mark-ready", reviewers: ["matt"] } }],
  "answer-threads": ({ world, input }) =>
    [...world.gh.prFor(input.branch!)!.threads.entries()]
      .filter(([, t]) => !t.resolved)
      .map(([id]) => ({ goal: `Answer review thread ${id}`, action: { kind: "resolve-thread", thread: id } })),
  "fix-ci": (_ctx, reason) =>
    reason === "checks-failed"
      ? [
          { goal: "Fix the failing check", action: { kind: "fix-ci" } },
          { goal: "Rerun flaky e2e", action: { kind: "rerun-flaky-e2e" } }
        ]
      : [],
  "file-pr": ({ input }) => [
    { goal: `Land a PR for: ${input.title}`, child: { type: "pull-request", title: `PR: ${input.title}`, input: { title: `PR: ${input.title}`, branch: "fix/sidebar-width" } } }
  ],
  "file-issue": ({ input }) => [
    { goal: "Fix: sidebar overflows at narrow widths", child: { type: "issue", title: "Sidebar overflows at narrow widths", input: { title: "Sidebar overflows at narrow widths", objective: input.objective } } }
  ]
};
