/** The flow behind the screens: `show` is what they read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { pickStamper } from "./models";
import { change, deskSchema, readDesk, resources, writer } from "./store";

const id = z.string().min(1).max(80);
// No stamp among them: only the checker's tools can set one.
const editInput = z.discriminatedUnion("do", [
  z.object({
    do: z.literal("add"),
    id,
    text: z.string(),
    writer,
    reply: z.string().max(200).nullable(),
    conversation: id,
    /** The model the team runs on, and those the app offers. */
    team: z.string().max(120),
    offered: z.array(z.string().max(120)).max(50),
  }),
  z.object({ do: z.literal("remove"), id }),
  z.object({ do: z.literal("reword"), id, claim: id }),
  z.object({ do: z.literal("restore"), id, claim: id }),
]);

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The desk after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ desk: deskSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => {
    if (input.do !== "add") return (await change(ctx, input)) as never;
    const { do: _, team, offered, ...draft } = input;
    return (await change(ctx, { do: "add", draft: { ...draft, stamper: pickStamper(draft.writer?.model ?? team, offered), at: Date.now() } })) as never;
  },
});

const show = defineView({
  scope: "user",
  description: "The drafts sent to Fact Stamp, with their claims and stamps.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: deskSchema, resources, execute: (_input, ctx) => readDesk(ctx) as never }),
});

export const createFlow = () => defineFlow({ kind: "fact-stamp", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "fact-stamp" });
