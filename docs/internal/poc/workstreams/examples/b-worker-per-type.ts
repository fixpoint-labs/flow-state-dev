// fallow-ignore-file unresolved-import
/**
 * Option B: a worker per type. Each session of `pull-request-worker` is one PR workstream, and its
 * phase lives in session state, so only the owner can read it.
 *
 * Same hand-written machine as A, minus the resource. Issue, Feature, Project and Release each get
 * their own worker flow like this one.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { prMerged } from "./gates";

const PHASES = ["pushed", "in-review", "feedback", "ci", "merged"] as const;

const sessionState = z.object({
  repo: z.string(),
  branch: z.string(),
  phase: z.enum(PHASES).default("pushed"),
  history: z.array(z.string()).default([]),
  done: z.boolean().default(false)
});

const step = handler({
  name: "pull-request-step",
  inputSchema: z.object({ event: z.string().optional() }),
  outputSchema: z.object({ moved: z.boolean() }),
  execute: async ({ event }, ctx) => {
    // State lives in ctx.session.state, private to the owner: Alice can never read it.
    // ...the same switch over phases and events as a-resource-driver.ts, writing
    // ctx.session.setState instead of a resource, and filing work on ctx.fns.board.
    return { moved: false };
  }
});

/** The worker's "I'm done" tool runs the done check; there is no other way to finish. */
const finish = handler({
  name: "pull-request-finish",
  inputSchema: z.object({}),
  outputSchema: z.object({ done: z.boolean(), why: z.string() }),
  execute: async (_input, ctx) => {
    const r = await prMerged(ctx.session.state, ctx);
    return "pass" in r ? { done: r.pass, why: r.why } : { done: false, why: "asks the owner" };
  }
});

export const pullRequestWorker = defineFlow({
  kind: "pull-request-worker",
  cardinality: "collection",
  sessionStateSchema: sessionState,
  actions: { step: { block: step }, finish: { block: finish } },
  internal: { actions: { onWorkstreamOpened: workstreamOpenedEntry() } } // FIX-1883: a workstream is a session
});

// Nesting: the Issue worker files a task on its own board whose run is a new
// pull-request-worker session, and reads that task's status to pass its "fixed" gate.

// Real export of @flow-state-dev/workforce, declared here so this sketch needs no package dependency.
declare function workstreamOpenedEntry(): unknown;
