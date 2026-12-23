/** The job list's flow: `show` is what the screens read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { isLeft } from "../ui/rules";
import { editList, editSchema, listSchema, readList, resources } from "./store";

const editInput = z.object({ edit: editSchema });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The list after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ list: listSchema, refused: z.string().optional() }),
  resources,
  execute: async ({ edit }, ctx) => (await editList(ctx, edit.do === "start" || edit.do === "add" || edit.do === "hand" ? { ...edit, at: Date.now() } : edit)) as never,
});

const show = defineView({
  scope: "user",
  description: "The jobs on the list, and how each one ended.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: listSchema, resources, execute: (_input, ctx) => readList(ctx) as never }),
});

/** The count on the page's tab: jobs that came back with a question, and jobs that never reached their teammate. A question a teammate puts midway isn't on this record: Teammates shows that one on the checker itself. */
const waiting = defineView({
  scope: "user",
  description: "How many jobs wait for the user.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: (_input, ctx) => {
      const list = readList(ctx);
      return list.jobs.filter((job) => (job.ending !== null && !job.settled && job.signed?.as === "needs") || isLeft(list, job, Date.now())).length;
    } }),
});

export const createFlow = () => defineFlow({ kind: "night-shift", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show, waiting } })({ id: "night-shift" });
