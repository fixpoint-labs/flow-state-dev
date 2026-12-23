/** Draft Review's flow: the views are what screens read, the actions how they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { apply, begin, documentOf, type Edit, latest, versionOf, wantsYou } from "../ui/rules";
import { revise, reviseInput } from "./revise";
import { editSchema, id, listSchema, openInput, reviewSchema } from "./schema";
import { addReview, changeReview, dropReview, listResources, readList, readReview, resources, told } from "./store";

/** Start a review of a text. One source has one review, so opening it again answers with the same id. */
const open = handler({
  name: "open",
  inputSchema: openInput,
  outputSchema: z.object({ id: z.string().optional(), refused: z.string().optional() }),
  resources,
  execute: (input, ctx) =>
    told(async () => {
      const { source } = input;
      const found = readList(ctx).find((one) => one.id === input.id || (source !== undefined && one.source?.kind === source.kind && one.source.id === source.id));
      if (found !== undefined) return { id: found.id };
      const review = begin({ ...input, id: input.id ?? `r-${crypto.randomUUID()}` }, Date.now());
      await addReview(ctx, review);
      return { id: review.id };
    }),
});
const editInput = z.object({ id, edits: z.array(editSchema).min(1).max(100) });
const edit = handler({
  name: "edit",
  inputSchema: editInput,
  // What is stored now, so the window that made the edit needn't wait for its next read.
  outputSchema: z.object({ review: reviewSchema.optional(), refused: z.string().optional() }),
  resources,
  execute: (input, ctx) => told(async () => ({ review: await changeReview(ctx, input.id, (now) => apply(now, input.edits as Edit[], Date.now())) })) as never,
});
const removeInput = z.object({ id });
const remove = handler({
  name: "remove",
  inputSchema: removeInput,
  outputSchema: z.object({ ok: z.boolean() }),
  resources,
  execute: async (input, ctx) => {
    await dropReview(ctx, input.id);
    return { ok: true };
  },
});

const list = defineView({
  scope: "user",
  description: "Every review, without its text.",
  block: handler({ name: "list", inputSchema: z.object({}), outputSchema: listSchema, resources: listResources, execute: (_input, ctx) => ({ reviews: [...readList(ctx)] }) as never }),
});
/** The count on the page's tab. */
const waiting = defineView({
  scope: "user",
  description: "How many reviews have something for the user to look at.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources: listResources, execute: (_input, ctx) => readList(ctx).filter(wantsYou).length }),
});
const show = defineView({
  scope: "user",
  description: "One review with its newest version and the numbers of the earlier ones, or null when it is gone.",
  block: handler({
    name: "show",
    inputSchema: z.object({ id }),
    outputSchema: z.object({ review: reviewSchema.nullable(), versions: z.array(z.object({ n: z.number(), at: z.number() })) }),
    resources,
    execute: async (input, ctx) => {
      const review = await readReview(ctx, input.id);
      if (review === undefined) return { review: null, versions: [] };
      return { review: { ...review, versions: [latest(review)] }, versions: review.versions.map(({ n, at }) => ({ n, at })) } as never;
    },
  }),
});
const documentInput = z.object({ id, version: z.number().int().min(1).optional() });
const document = defineView({
  scope: "user",
  description: "One version of a document as Markdown and as it is drawn: the newest, unless `version` names one. Says which version is approved.",
  block: handler({
    name: "document",
    inputSchema: documentInput,
    outputSchema: z.object({ title: z.string(), version: z.number(), approved: z.number().nullable(), text: z.string(), drawn: reviewSchema.shape.versions.element }).nullable(),
    resources,
    execute: async (input, ctx) => {
      const review = await readReview(ctx, input.id);
      const version = review === undefined ? undefined : input.version === undefined ? latest(review) : versionOf(review, input.version);
      if (review === undefined || version === undefined) return null;
      return { title: review.title, version: version.n, approved: review.approved?.n ?? null, text: documentOf(version.blocks), drawn: version } as never;
    },
  }),
});

export const createFlow = () =>
  defineFlow({
    kind: "draft-review",
    actions: { open: { inputSchema: openInput, block: open }, edit: { inputSchema: editInput, block: edit }, remove: { inputSchema: removeInput, block: remove }, revise: { inputSchema: reviseInput, block: revise } },
    views: { list, waiting, show, document },
  })({ id: "draft-review" });
