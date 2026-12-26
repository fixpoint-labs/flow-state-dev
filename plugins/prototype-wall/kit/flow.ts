/** The wall's flow: `show` is what hangs on it, `code` one version's code, and `edit` the one way a screen changes it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { codeResources, dropCode, editSchema, editWall, readCode, readWall, resources, wallSchema } from "./store";

const editInput = z.object({ edits: z.array(editSchema).min(1).max(6) });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The wall after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ wall: wallSchema, refused: z.string().optional() }),
  resources: codeResources,
  execute: async (input, ctx) => {
    const before = readWall(ctx);
    const done = await editWall(ctx, () => input.edits);
    if (done.refused === undefined && input.edits.some((one) => one.do === "remove")) await dropCode(ctx, before, done.wall);
    return done as never;
  },
});

const show = defineView({
  scope: "user",
  description: "What hangs on the prototype wall, without the code.",
  block: handler({
    name: "show",
    inputSchema: z.object({}),
    // The server's clock, which says how long a build has run.
    outputSchema: z.object({ wall: wallSchema, now: z.number() }),
    resources,
    execute: (_input, ctx) => ({ wall: readWall(ctx), now: Date.now() }) as never,
  }),
});

const codeInput = z.object({ id: z.string() });
const code = defineView({
  scope: "user",
  description: "One version's code. It changes only when its builder repairs it.",
  block: handler({
    name: "code",
    inputSchema: codeInput,
    outputSchema: z.object({ html: z.string().nullable() }),
    resources: codeResources,
    execute: async (input, ctx) => ({ html: (await readCode(ctx, input.id)) ?? null }),
  }),
});

export const createFlow = () => defineFlow({ kind: "prototype-wall", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show, code } })({ id: "prototype-wall" });
