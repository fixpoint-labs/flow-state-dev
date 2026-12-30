/**
 * What legs w, seam and j5 write at, served by `probe.config.mts`: a flow that declares, at user and org scope, the two kinds of
 * resource a client might write without a flow.
 *
 * - `userSkills`, `orgSkills`: a skills collection, whose `client.content`
 *   grants create, update and delete. The content routes must still answer
 *   501 at user and org scope (the exemption until FIX-2633).
 * - `notes`: a user resource with no `runBy`; `noteBook`: a user collection
 *   with no `runBy` whose content grants writes. A client write to either is
 *   refused, through the action route and through a content route.
 * - `pinsSeen`, a user view reading the pins another flow declares: the gap sweep's seam, a
 *   pin through the default write flow reaching a view in another flow.
 * - three views that each call a model, at session, user and org scope:
 *   each must be refused (`view_model_call`).
 */
import { defineFlow, defineResource, defineResourceCollection, defineView, generator, handler } from "@flow-state-dev/core";
import { defineSkillsCollection } from "@flow-state-dev/orchestration";
import { z } from "zod";

/** The user every request to the probe host is answered as. */
export const PROBE_USER = "u_closure";

/** The org every request to the probe host is in. */
export const PROBE_ORG = "closure-org";

/** The pins: a user resource written through the default write flow, as an app declares one. */
export const appPins = defineResource({
  ref: "closure-app-pins",
  scope: "user",
  stateSchema: z.object({ pinned: z.array(z.string()).default([]) }),
  client: { expose: ["pinned"] },
  runBy: "default",
});

/** The flow's kind and id. */
export const PROBE_FLOW = "closure-probe";

/** The resources, by the name a content route takes. */
export const probeResources = {
  userSkills: defineSkillsCollection({ scope: "user", prefix: "closure-user-skills" }),
  orgSkills: defineSkillsCollection({ scope: "org", prefix: "closure-org-skills" }),
  notes: defineResource({ ref: "closure-notes", scope: "user", stateSchema: z.object({ text: z.string().default("") }), client: { expose: ["text"] } }),
  noteBook: defineResourceCollection({
    pattern: "closure-note-book/**",
    scope: "user",
    stateSchema: z.object({ text: z.string().default("") }),
    client: { content: { read: true, create: true, update: true, delete: true } },
  }),
};

/** A model call planted in a view, at each scope a view runs at: journey j5 reads each one refused. */
const summarize = generator({ name: "closure-summarize", model: "openai/gpt-6-luna", prompt: "Summarize.", outputSchema: z.object({ text: z.string() }) });
export const MODEL_VIEWS = { session: "summarizeSession", user: "summarizeUser", org: "summarizeOrg" } as const;

/** The seam: a view on this flow that reads the pins, which `closure-pins` declares and the default write flow writes. */
export const PINS_SEEN_VIEW = "pinsSeen";
const pinsSeen = handler({
  name: "closure-pins-seen",
  inputSchema: z.object({}),
  outputSchema: z.object({ pinned: z.array(z.string()) }),
  resources: { appPins },
  execute: async (_input, ctx) => ({ pinned: [...((ctx.resources.appPins.state as { pinned?: string[] }).pinned ?? [])] }),
});

/** An action that only takes its time: another request of the user's, running while a control writes. */
export const BUSY_ACTION = "busy";
const busy = handler({
  name: "closure-busy",
  inputSchema: z.object({ ms: z.number() }),
  outputSchema: z.object({ waited: z.number() }),
  execute: async ({ ms }) => {
    await new Promise((r) => setTimeout(r, ms));
    return { waited: ms };
  },
});

export default [
  defineFlow({ kind: "closure-pins", resources: { appPins }, actions: {} } as never)({ id: "closure-pins" } as never) as { id: string },
  defineFlow({
    kind: PROBE_FLOW,
    resources: probeResources,
    actions: { [BUSY_ACTION]: { inputSchema: z.object({ ms: z.number() }), block: busy } },
    views: {
      [MODEL_VIEWS.session]: defineView({ scope: "session", block: summarize }),
      [MODEL_VIEWS.user]: defineView({ scope: "user", block: summarize }),
      [MODEL_VIEWS.org]: defineView({ scope: "org", block: summarize }),
      [PINS_SEEN_VIEW]: defineView({ scope: "user", block: pinsSeen }),
    },
  } as never)({ id: PROBE_FLOW } as never) as { id: string },
];
