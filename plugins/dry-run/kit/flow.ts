/** The plan's flow: `show` is what the screens read. Starting a check runs a model; settling a gap doesn't. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { type Edit, LONGEST, openGaps } from "../ui/rules";
import { planSchema, resources } from "./dry-run-resource";
import { modelFor } from "./models";
import { READING, reading, REVIEW, review } from "./prompts";
import { change, readPlan } from "./store";

/** The plan after a change, so the window that made it needn't wait for its next read. */
const changed = z.object({ plan: planSchema, refused: z.string().optional() });
/** The run a change started. `refused`: it didn't, and why. */
const cue = z.object({ run: z.string(), refused: z.string().optional() });
type Cue = z.infer<typeof cue>;

/** Whether run `run` is still the one that is on, and `phase` what it waits for. */
const isOn = (ctx: unknown, { run }: Cue, phase: "reading" | "checking") => {
  const plan = readPlan(ctx as never);
  return plan.run === run && plan.phase === phase;
};
const none = (name: string) => handler({ name, inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
/** Make `edit`, with a new run and a model this server allows for `wanted`. */
async function begin(ctx: unknown, wanted: string, edit: (run: string, model: string) => Edit): Promise<Cue> {
  const run = crypto.randomUUID();
  const model = modelFor(wanted);
  if (model === undefined) return { run, refused: "There is no key for a model Dry Run can use. Add one in Settings." };
  const { refused } = await change(ctx as never, edit(run, model));
  return { run, ...(refused === undefined ? {} : { refused }) };
}

// --- Reading and checking a plan --------------------------------------------------------------

const readingSchema = z.object({ title: z.string(), deadline: z.string(), background: z.array(z.string()), steps: z.array(z.object({ text: z.string(), who: z.string() })) });
const read = generator({
  name: "read",
  model: (_input: Cue, ctx) => readPlan(ctx as never).model,
  inputSchema: cue,
  outputSchema: readingSchema,
  resources,
  prompt: READING,
  user: (_input, ctx) => reading(readPlan(ctx as never).text),
});
const reviewSchema = z.object({
  findings: z.array(z.object({ step: z.number(), why: z.string(), how: z.enum(["stops", "confirm"]), given: z.number(), who: z.string(), what: z.string(), task: z.string(), after: z.number() })),
});
const look = generator({
  name: "review",
  model: (_input: Cue, ctx) => readPlan(ctx as never).model,
  inputSchema: cue,
  outputSchema: reviewSchema,
  resources,
  prompt: REVIEW,
  user: (_input, ctx) => review(readPlan(ctx as never)),
});

const keepRun = (name: string) => handler({ name, inputSchema: cue, outputSchema: z.string(), execute: ({ run }) => run });
/** An answer is stored for the run that asked, and a call that failed is stored as no answer. */
const readIt = sequencer({ name: "readIt", inputSchema: cue })
  .parallel({ run: keepRun("readRun"), reading: read.rescue([{ block: none("noReading") }]) })
  .tap(
    handler({
      name: "keepReading",
      inputSchema: z.object({ run: z.string(), reading: readingSchema.nullable() }),
      resources,
      execute: async (input, ctx) => void (await change(ctx, { do: "read", ...input })),
    }),
  );
const checkIt = sequencer({ name: "checkIt", inputSchema: cue })
  .parallel({ run: keepRun("checkRun"), found: look.rescue([{ block: none("noReview") }]) })
  .tap(
    handler({
      name: "keepReview",
      inputSchema: z.object({ run: z.string(), found: reviewSchema.nullable() }),
      resources,
      execute: async ({ run, found }, ctx) => void (await change(ctx, { do: "review", run, findings: found?.findings ?? null })),
    }),
  );
const answer = handler({ name: "answer", inputSchema: cue, outputSchema: changed, resources, execute: ({ refused }, ctx) => ({ plan: readPlan(ctx), ...(refused === undefined ? {} : { refused }) }) as never });

const startInput = z.object({ id: z.string().min(1).max(60), over: z.string().max(60), text: z.string().max(LONGEST.text * 2), keep: z.boolean(), model: z.string().min(1).max(200) });
const start = sequencer({ name: "start", inputSchema: startInput, outputSchema: changed })
  .step(handler({ name: "put", inputSchema: startInput, outputSchema: cue, resources, execute: (input, ctx) => begin(ctx, input.model, (run, model) => ({ do: "start", ...input, model, run })) }))
  .tapIf((input, ctx) => isOn(ctx, input, "reading"), readIt)
  .tapIf((input, ctx) => isOn(ctx, input, "checking"), checkIt)
  .step(answer);
const againInput = z.object({ model: z.string().min(1).max(200) });
const again = sequencer({ name: "again", inputSchema: againInput, outputSchema: changed })
  .step(handler({ name: "checkAgain", inputSchema: againInput, outputSchema: cue, resources, execute: (input, ctx) => begin(ctx, input.model, (run, model) => ({ do: "again", model, run })) }))
  .tapIf((input, ctx) => isOn(ctx, input, "checking"), checkIt)
  .step(answer);

// --- Changes without a model -------------------------------------------------------------------

const editInput = z.object({
  edit: z.discriminatedUnion("do", [
    z.object({ do: z.literal("settle"), gap: z.string(), as: z.enum(["open", "planned", "settled", "dismissed"]) }),
    z.object({ do: z.literal("own"), id: z.string(), step: z.string(), who: z.string().max(LONGEST.name) }),
    z.object({ do: z.literal("clear"), id: z.string() }),
  ]),
});
const edit = handler({ name: "edit", inputSchema: editInput, outputSchema: changed, resources, execute: async (input, ctx) => (await change(ctx, input.edit)) as never });

const show = defineView({
  scope: "user",
  description: "The plan being checked: its steps, who does them, and what it still lacks.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: planSchema, resources, execute: (_input, ctx) => readPlan(ctx) as never }),
});
/** The count on the page's tab. */
const waiting = defineView({
  scope: "user",
  description: "How many things the plan still lacks.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: (_input, ctx) => openGaps(readPlan(ctx)).length }),
});
/** Whether a check can run, for a user whose teammates answer on `model`. */
const ready = defineView({
  scope: "user",
  description: "The model a check would run on, or null when there is no key for one.",
  inputSchema: againInput,
  block: handler({ name: "ready", inputSchema: againInput, outputSchema: z.object({ model: z.string().nullable() }), execute: ({ model }) => ({ model: modelFor(model) ?? null }) }),
});

export const createFlow = () =>
  defineFlow({
    kind: "dry-run",
    actions: { start: { inputSchema: startInput, block: start }, again: { inputSchema: againInput, block: again }, edit: { inputSchema: editInput, block: edit } },
    views: { show, waiting, ready },
  } as never)({ id: "dry-run" });
