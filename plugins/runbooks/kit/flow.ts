/** The plugin's flow: `shelf` and `run` are what its screens read, `waiting` is the count on its tab, the actions the only ways they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { brief, dayOf, needsYou, pressing } from "../ui/rules";
import { draft } from "./drafts";
import { editRun, editSchema, idSchema, readRun, readRunbooks, readRuns, removeRunbook, resources, runbookSchema, runSchema, saveRunbook, startRun } from "./store";

const refused = z.string().optional();
const ran = z.object({ run: runSchema.optional(), refused });

const save = handler({
  name: "save",
  inputSchema: z.object({ runbook: runbookSchema.omit({ updatedAt: true, version: true }), seen: z.number().int().min(0) }),
  outputSchema: z.object({ runbook: runbookSchema.optional(), refused }),
  resources,
  execute: (input, ctx) => saveRunbook(ctx, input.runbook, input.seen) as never,
});
const remove = handler({ name: "remove", inputSchema: z.object({ id: idSchema }), outputSchema: z.object({ refused }), resources, execute: (input, ctx) => removeRunbook(ctx, input.id) as never });
const start = handler({
  name: "start",
  inputSchema: z.object({ runbook: idSchema, id: idSchema, name: z.string(), values: z.record(z.string(), z.string()), zone: z.string() }),
  // The run after it, so the window that did it needn't wait for its next read.
  outputSchema: ran,
  resources,
  execute: (input, ctx) => startRun(ctx, input) as never,
});
const edit = handler({ name: "edit", inputSchema: z.object({ id: idSchema, edit: editSchema }), outputSchema: ran, resources, execute: (input, ctx) => editRun(ctx, input.id, input.edit) as never });

const shelf = defineView({
  scope: "user",
  description: "Every runbook, and every run without its long texts.",
  block: handler({
    name: "shelf",
    inputSchema: z.object({}),
    outputSchema: z.object({ runbooks: z.array(runbookSchema), runs: z.array(runSchema) }),
    resources,
    execute: async (_input, ctx) => ({ runbooks: readRunbooks(ctx), runs: (await readRuns(ctx)).map(brief) }) as never,
  }),
});
const run = defineView({
  scope: "user",
  description: "One run in full.",
  block: handler({ name: "run", inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ run: runSchema.nullable() }), resources, execute: async (input, ctx) => ({ run: (await readRun(ctx, input.id)) ?? null }) as never }),
});
const waiting = defineView({
  scope: "user",
  description: "How many runs wait for the user, or have a step that is late or due today.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: async (_input, ctx) => (await readRuns(ctx)).filter((one) => needsYou(one, Date.now()) || pressing(one, dayOf(Date.now(), one.zone)) !== undefined).length }),
});

const actions = { save, remove, start, edit, draft };
export const createFlow = () =>
  defineFlow({
    kind: "runbooks",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { shelf, run, waiting },
  })({ id: "runbooks" });
