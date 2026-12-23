/** The spec's flow: `show` is what the screens read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { editSchema, editSpec, readShown, resources, shownSchema } from "./store";

const editInput = z.object({ edits: z.array(editSchema).min(1).max(60) });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The spec after the edit, so the window that made it needn't wait for its next read.
  outputSchema: shownSchema.extend({ refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => (await editSpec(ctx, "You", () => input.edits)) as never,
});

const show = defineView({
  scope: "user",
  description: "The living spec: its lines, their proofs, and whether the project's files still hold them.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: shownSchema, resources, execute: async (_input, ctx) => (await readShown(ctx)) as never }),
});

export const createFlow = () => defineFlow({ kind: "living-spec", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "living-spec" });
