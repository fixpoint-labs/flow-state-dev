/** The flow behind the screens: `show` is what they read, `edit` the one way they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { z } from "zod";
import { toReview } from "../ui/rules";
import { pickStamper } from "./models";
import { against, change, deskSchema, forScreens, readDesk, resources, writer } from "./store";

const id = z.string().min(1).max(80);
/** What the claim said on the screen that sent the edit. */
const says = z.string();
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
    /** The model the reply's teammate runs on now, or else the team: a guess at the writer's when the reply doesn't say. */
    team: z.string().max(120),
  }),
  z.object({ do: z.literal("remove"), id }),
  z.object({ do: z.literal("reword"), id, claim: id, says, wording: z.string().max(1_000).optional() }),
  z.object({ do: z.literal("rewordAll"), id, wordings: z.array(z.string()) }),
  z.object({ do: z.literal("keep"), id, claim: id, says, note: z.string().max(1_000).nullable() }),
  z.object({ do: z.literal("restore"), id, claim: id, says }),
]);

const added = ({ do: _, team, ...draft }: Extract<z.infer<typeof editInput>, { do: "add" }>, models: ModelResolver) => ({ do: "add" as const, draft: { ...draft, stamper: pickStamper(draft.writer?.model || team, models), at: Date.now() } });

const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The desk after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z.object({ desk: deskSchema, refused: z.string().optional() }),
  resources,
  execute: async (input, ctx) => {
    const done = await change(ctx, input.do === "add" ? added(input, ctx.resolveModel) : input);
    return { ...done, desk: forScreens(done.desk) } as never;
  },
});

const show = defineView({
  scope: "user",
  description: "The drafts sent to Fact Stamp, with their claims and stamps.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: deskSchema, resources, execute: (_input, ctx) => forScreens(readDesk(ctx)) as never }),
});

/** The count on the page's tab: the newest draft's claims that wait for the writer. Older drafts don't nag. */
const waiting = defineView({
  scope: "user",
  description: "How many claims of the newest draft wait for the writer.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: (_input, ctx) => readDesk(ctx).drafts[0]?.claims.filter(toReview).length ?? 0 }),
});

export const createFlow = () => defineFlow({ kind: "fact-stamp", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show, waiting } })({ id: "fact-stamp" });
