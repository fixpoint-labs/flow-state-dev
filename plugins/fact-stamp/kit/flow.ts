/** The flow behind the screens: `show` is what they read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { pickStamper } from "./models";
import { against, change, deskSchema, forScreens, readDesk, resources, writer } from "./store";

const id = z.string().min(1).max(80);
// No stamp among them: only the checker's tools can set one.
const editInput = z.discriminatedUnion("do", [
  z.object({
    do: z.literal("add"),
    id,
    text: z.string(),
    against,
    writer,
    reply: z.string().max(200).nullable(),
    conversation: id,
    /** The model the team runs on. */
    team: z.string().max(120),
  }),
  z.object({ do: z.literal("remove"), id }),
  z.object({ do: z.literal("reword"), id, claim: id, wording: z.string().max(1_000).optional() }),
  z.object({ do: z.literal("rewordAll"), id }),
  z.object({ do: z.literal("keep"), id, claim: id, note: z.string().max(1_000).nullable() }),
  z.object({ do: z.literal("restore"), id, claim: id }),
]);

const added = ({ do: _, team, ...draft }: Extract<z.infer<typeof editInput>, { do: "add" }>) => ({ do: "add" as const, draft: { ...draft, stamper: pickStamper(draft.writer?.model ?? team), at: Date.now() } });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The desk after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ desk: deskSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => {
    const done = await change(ctx, input.do === "add" ? added(input) : input);
    return { ...done, desk: forScreens(done.desk) } as never;
  },
});

const show = defineView({
  scope: "user",
  description: "The drafts sent to Fact Stamp, with their claims and stamps.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: deskSchema, resources, execute: (_input, ctx) => forScreens(readDesk(ctx)) as never }),
});

export const createFlow = () => defineFlow({ kind: "fact-stamp", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "fact-stamp" });
