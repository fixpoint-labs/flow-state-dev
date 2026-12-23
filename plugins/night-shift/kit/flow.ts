/** The night's flow: `show` is what the screens read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { editNight, editSchema, nightSchema, readNight, resources } from "./store";

const editInput = z.object({ edit: editSchema });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The night after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ night: nightSchema, refused: z.string().optional() }),
  resources,
  execute: async ({ edit }, ctx) => (await editNight(ctx, edit.do === "start" || edit.do === "add" || edit.do === "hand" ? { ...edit, at: Date.now() } : edit)) as never,
});

const show = defineView({
  scope: "user",
  description: "Tonight's jobs, and how each one ended.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: nightSchema, resources, execute: (_input, ctx) => readNight(ctx) as never }),
});

export const createFlow = () => defineFlow({ kind: "night-shift", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "night-shift" });
