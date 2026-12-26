/** Voice Print's flow: `show`, `draft` and `waiting` are what its screens read, the actions how they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { accepted, added, allowed, arrived, asked, cleared, type Drafts, dropped, finished, LONGEST, MOST, NO_DRAFTS, putBack, removed, reopened, reworded, taken, typed, type Voice } from "../ui/rules";
import { check, checkInput } from "./check";
import { learn, learnInput } from "./learn";
import { study, studyInput } from "./study";
import { changeDrafts, changeVoice, draftSchema, readDrafts, readVoice, resources, ruleSchema, told, voiceSchema } from "./store";

const id = z.string().min(1).max(80);
const name = z.string().min(1).max(80);
const text = z.string().max(200_000);
/** An answer to a change: nothing more when it held, or why it was refused. `id` is the draft a reply became. */
const answer = z.object({ refused: z.string().optional(), id: z.string().optional() });

/** One change to a record, refused in words. */
const action = <I extends z.ZodTypeAny>(actionName: string, inputSchema: I, make: (input: z.infer<I>, ctx: BlockContext) => Promise<unknown>) =>
  handler({
    name: actionName,
    inputSchema,
    outputSchema: answer,
    resources,
    execute: async (input, ctx) => {
      const out = await told(async () => ((await make(input as z.infer<I>, ctx)) as { id?: string } | undefined) ?? {});
      return "refused" in out ? { refused: out.refused as string } : typeof (out as { id?: unknown }).id === "string" ? { id: (out as { id: string }).id } : {};
    },
  });
const onDrafts = <I extends z.ZodTypeAny>(actionName: string, schema: I, next: (now: Drafts, input: z.infer<I>) => Drafts) =>
  action(actionName, schema, async (input, ctx) => void (await changeDrafts(ctx, (now) => next(now, input))));
const onVoice = <I extends z.ZodTypeAny>(actionName: string, schema: I, next: (now: Voice, input: z.infer<I>) => Voice) =>
  action(actionName, schema, async (input, ctx) => void (await changeVoice(ctx, (now) => next(now, input))));

const actions = [
  onDrafts("asked", z.object({ id, ask: z.string().min(1).max(LONGEST.ask), by: name, rules: z.number().int().min(0).nullable(), turn: z.object({ flow: z.string().max(80), request: z.string().max(200) }) }), asked),
  onDrafts("arrived", z.object({ id, text: text.optional(), problem: z.string().max(400).optional() }), (now, input) => arrived(now, input.id, input.text === undefined ? { problem: input.problem ?? "It didn't arrive." } : { text: input.text })),
  action("take", z.object({ id, text, by: name }), async (input, ctx) => {
    let made = input.id;
    await changeDrafts(ctx, (now) => {
      const out = taken(now, input);
      made = out.id;
      return out.drafts;
    });
    return { id: made };
  }),
  onDrafts("typed", z.object({ id, final: text }), (now, input) => typed(now, input.id, input.final)),
  onDrafts("finish", z.object({ id, final: text }), (now, input) => finished(now, input.id, input.final)),
  onDrafts("reopen", z.object({ id }), (now, input) => reopened(now, input.id)),
  onDrafts("remove", z.object({ id }), (now, input) => removed(now, input.id)),
  onVoice("add", z.object({ text: z.string().max(1_000) }), (now, input) => added(now, input.text)),
  onVoice("accept", z.object({ ids: z.array(id).max(MOST.rules) }), (now, input) => accepted(now, input.ids)),
  onVoice("reword", z.object({ id, text: z.string().max(1_000) }), (now, input) => reworded(now, input.id, input.text)),
  onVoice("drop", z.object({ id }), (now, input) => dropped(now, input.id)),
  onVoice("putBack", z.object({ rule: ruleSchema, at: z.number().int().min(0) }), (now, input) => putBack(now, input.rule, input.at)),
  onVoice("allow", z.object({ worker: z.string().min(1).max(200), on: z.boolean() }), (now, input) => allowed(now, input.worker, input.on)),
  action("forget", z.object({}), async (_input, ctx) => {
    // The drafts first: edits being read now find theirs gone. Any that looked just before are stopped by `cleared`.
    await changeDrafts(ctx, (now) => ({ ...NO_DRAFTS, version: now.version + 1 }));
    await changeVoice(ctx, cleared);
  }),
];

const line = draftSchema.omit({ original: true, final: true }).extend({ hasText: z.boolean() });
const show = defineView({
  scope: "user",
  description: "Voice Print's rules, who writes by them, and its drafts without their text.",
  block: handler({
    name: "show",
    inputSchema: z.object({}),
    outputSchema: z.object({ voice: voiceSchema.omit({ dropped: true }), drafts: z.array(line), version: z.number() }),
    resources,
    execute: (_input, ctx) => {
      const { dropped: _dropped, ...voice } = readVoice(ctx);
      const { drafts, version } = readDrafts(ctx);
      return { voice, drafts: drafts.map(({ original, final: _final, ...rest }) => ({ ...rest, hasText: original !== "" })), version: voice.version + version } as never;
    },
  }),
});
/** The count on the page's tab. */
const waiting = defineView({
  scope: "user",
  description: "How many drafts are there to edit, and learned rules to say yes to.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: (_input, ctx) => readDrafts(ctx).drafts.filter((one) => one.state === "ready").length + readVoice(ctx).rules.filter((rule) => !rule.on).length }),
});
const draft = defineView({
  scope: "user",
  description: "One draft with its text, or null when it is gone.",
  block: handler({
    name: "draft",
    inputSchema: z.object({ id }),
    outputSchema: z.object({ draft: draftSchema.nullable(), version: z.number() }),
    resources,
    execute: (input, ctx) => {
      const now = readDrafts(ctx);
      return { draft: now.drafts.find((one) => one.id === input.id) ?? null, version: now.version } as never;
    },
  }),
});

export const createFlow = () =>
  defineFlow({
    kind: "voice-print",
    actions: { ...Object.fromEntries(actions.map((block) => [block.name, { inputSchema: block.inputSchema, block }])), learn: { inputSchema: learnInput, block: learn }, study: { inputSchema: studyInput, block: study }, check: { inputSchema: checkInput, block: check } } as never,
    views: { show, draft, waiting },
  })({ id: "voice-print" });
