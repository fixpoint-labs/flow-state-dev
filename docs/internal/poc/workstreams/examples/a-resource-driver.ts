// fallow-ignore-file unresolved-import
/**
 * Option A: the workstream is a resource; a driver flow per type moves it through phases.
 *
 * The author writes three things per type: the resource, the driver flow, and the phase machine
 * inside it. The driver also needs a session per workstream to hold the work it files, so A
 * carries B's sessions too.
 */
import { defineFlow, defineResource, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { prMerged, readyAndReviewed, remoteBranchAndPr, requiredChecksGreen, threadsResolved } from "./gates";

const PHASES = ["pushed", "in-review", "feedback", "ci", "merged"] as const;

// 1. The resource. Project members read it; FIX-1793's rule lets the owner write it.
export const pullRequestWorkstream = defineResource({
  stateSchema: z.object({
    repo: z.string(),
    branch: z.string(),
    phase: z.enum(PHASES).default("pushed"),
    history: z.array(z.string()).default([]),
    done: z.boolean().default(false)
  }),
  // proposed: a write rule narrower than owner-writes, or any tool running as the owner can
  // set done: true. The POC showed the store accepting exactly that.
  writableBy: "flow:pull-request-driver"
});

// 2. The phase machine, by hand. Every type gets its own.
const step = handler({
  name: "pull-request-step",
  inputSchema: z.object({ event: z.string().optional() }),
  outputSchema: z.object({ moved: z.boolean() }),
  execute: async ({ event }, ctx) => {
    const ws = ctx.resources.workstream; // the resource above, bound by the driver session
    const s = ws.state;
    if (event === "new-review-comment" && (s.phase === "ci" || s.phase === "merged")) {
      await ws.setState({ ...s, phase: "feedback", history: [...s.history, "<-feedback"] });
      await ctx.fns.board.add(answerThreadsTasks(s)); // the driver's own session board
      return { moved: true };
    }
    if (event === "checks-failed" && s.phase === "ci") {
      await ws.setState({ ...s, history: [...s.history, "<-ci"] });
      await ctx.fns.board.add([{ goal: "Fix the failing check" }]);
      return { moved: true };
    }
    const gate = { pushed: remoteBranchAndPr, "in-review": readyAndReviewed, feedback: threadsResolved, ci: requiredChecksGreen, merged: prMerged }[s.phase];
    const r = await gate(s, ctx);
    if (!("pass" in r) || !r.pass) return { moved: false };
    if (s.phase === "merged") {
      await ws.setState({ ...s, done: true, history: [...s.history, "DONE"] });
    } else {
      const next = PHASES[PHASES.indexOf(s.phase) + 1]!;
      await ws.setState({ ...s, phase: next, history: [...s.history, next] });
      if (next === "in-review") await ctx.fns.board.add([{ goal: "Mark ready and request review" }]);
      if (next === "feedback") await ctx.fns.board.add(answerThreadsTasks(s));
    }
    return { moved: true };
  }
});

// 3. The driver flow, which is also a worker. One per type.
export const pullRequestDriver = defineFlow({
  kind: "pull-request-driver",
  resources: { workstream: pullRequestWorkstream },
  actions: { step: { block: step } }, // woken by GitHub webhooks and by its board draining
  internal: { actions: { onWorkstreamOpened: { block: step } } }
});

declare function answerThreadsTasks(s: { repo: string; branch: string }): { goal: string }[];
