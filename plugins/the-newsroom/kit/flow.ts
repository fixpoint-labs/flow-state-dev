/** The newsroom's flow: `show` is what the screens read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { editNewsroom, editSchema, newsroomSchema, readNewsroom, resources } from "./store";

const editInput = z.object({ edit: editSchema });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The stories after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ newsroom: newsroomSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => (await editNewsroom(ctx, input.edit)) as never,
});

const show = defineView({
  scope: "user",
  description: "The newsroom's stories: where each one is, what every desk filed, and why it was sent back.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: newsroomSchema, resources, execute: (_input, ctx) => readNewsroom(ctx) as never }),
});

/** The one flow the kit installs. */
export const createFlow = () => defineFlow({ kind: "the-newsroom", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "the-newsroom" });
