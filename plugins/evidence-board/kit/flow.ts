/** The board's flow: `show` is what the screens read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { boardSchema, editBoard, editSchema, readBoard, resources } from "./store";

const editInput = z.object({ edits: z.array(editSchema).min(1).max(60) });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The board after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ board: boardSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => (await editBoard(ctx, () => input.edits)) as never,
});

const show = defineView({
  scope: "user",
  description: "The evidence board: the user's questions, with their answers and evidence.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: boardSchema, resources, execute: (_input, ctx) => readBoard(ctx) as never }),
});

export const createFlow = () => defineFlow({ kind: "evidence-board", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "evidence-board" });
