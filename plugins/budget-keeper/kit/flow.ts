/** Budget Keeper's flow: `show`, `prices`, `catalog`, `days` and `waiting` are what the screens read, `edit` changes the record, `refresh` and `look` fetch the public lists, `try` puts one job to two models. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { LISTED } from "../ui/listed";
import { apply, begin, comparable, daysThisMonth, finish, LONGEST, overUnseen, plainId, pricesOf, Refused, spendOf, stateOf, type Tokens, triesUsage } from "../ui/rules";
import { fetchCatalog } from "./catalog";
import { fetchPrices } from "./prices";
import { askedSchema, catalogResources, catalogSchema, editSchema, keep, keepCatalog, keepList, listSchema, priceResources, readDays, readKeptCatalog, readList, readShown, resources, RUN, shownSchema, usageResources } from "./store";

const answered = z.object({ shown: shownSchema, refused: z.string().optional() });

const editInput = z.object({ edit: editSchema });
const edit = handler({
  name: "budget-keeper-edit",
  inputSchema: editInput,
  outputSchema: answered,
  resources,
  execute: async (input, ctx) => (await keep(ctx, (now) => apply(now, input.edit))) as never,
});

const refresh = handler({
  name: "budget-keeper-refresh",
  inputSchema: z.object({}),
  outputSchema: listSchema,
  resources: priceResources,
  execute: async (_input, ctx) => {
    const list = await fetchPrices(Date.now());
    await keepList(ctx, list);
    return list as never;
  },
});

/** Fetch what models can do. Answers only when, since the list itself is long and the `catalog` view has it. */
const look = handler({
  name: "budget-keeper-look",
  inputSchema: z.object({}),
  outputSchema: z.object({ at: z.number() }),
  resources: catalogResources,
  execute: async (_input, ctx) => {
    const found = await fetchCatalog(Date.now());
    await keepCatalog(ctx, found);
    return { at: found.at };
  },
});

const tryInput = askedSchema.extend({ instructions: z.string().transform((text) => text.slice(0, LONGEST.instructions)) });
type TryInput = z.infer<typeof tryInput>;
const oneAnswer = z.object({ text: z.string().nullable(), why: z.string().nullable() });

const NO_TOOLS = "You have no tools or files here, and this is the only message you will get. Do the whole job in this one reply, from the words you were given. Don't ask questions back.";
/** The same job to one of the two models. A model that fails is said on the try, and never stops the other. */
const answerOn = (side: "from" | "to") =>
  sequencer({ name: `budget-keeper-${side}`, inputSchema: tryInput })
    .step(
      generator({
        name: `budget-keeper-answer-${side}`,
        inputSchema: tryInput,
        model: (input) => input[side],
        prompt: (input) => `${input.instructions}\n\n${NO_TOOLS}`,
        user: (input) => input.job,
        itemVisibility: { client: false, history: false },
      }),
    )
    .map((text) => ({ text: String(text) as string | null, why: null as string | null }))
    .rescue([
      {
        block: handler({
          name: `budget-keeper-silent-${side}`,
          inputSchema: z.any(),
          outputSchema: oneAnswer,
          execute: (failed: unknown) => ({ text: null, why: whyOf(failed) }),
        }),
      },
    ]);

function whyOf(failed: unknown): string | null {
  const error = (failed as { error?: unknown } | null)?.error ?? failed;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : null;
}

/** What `model` used in this request, which calls each model once. */
function usedBy(ctx: BlockContext, model: string): Tokens | null {
  const id = plainId(model);
  const found = Object.entries(ctx.request.tokenUsage.byModel).find(([called]) => plainId(called) === id)?.[1];
  return found === undefined ? null : { input: found.prompt, output: found.completion };
}

const whichTry = askedSchema.pick({ id: true, from: true, to: true });
const settle = handler({
  name: "budget-keeper-settle",
  inputSchema: z.object({ from: oneAnswer, to: oneAnswer, asked: whichTry }),
  outputSchema: answered,
  resources,
  execute: async ({ from, to, asked }, ctx) => {
    const used = { from: usedBy(ctx, asked.from), to: usedBy(ctx, asked.to) };
    return (await keep(ctx, (now) => finish(now, asked, { answers: { from: from.text, to: to.text }, used, why: from.why ?? to.why }, Date.now()))) as never;
  },
});

const start = handler({
  name: "budget-keeper-start",
  inputSchema: tryInput,
  outputSchema: answered.extend({ asked: tryInput }),
  resources: { ...resources, ...priceResources },
  execute: async (asked, ctx) => {
    const { instructions: _kept, ...entry } = asked;
    // Which answer comes first is drawn here and stays here until there is a pick.
    const first = crypto.getRandomValues(new Uint8Array(1))[0]! % 2 === 0 ? "from" : "to";
    const allowed = comparable(readList(ctx) ?? LISTED, asked.from, asked.to);
    const started = await keep(ctx, (now) => {
      if (!allowed) throw new Refused("Budget Keeper can't compare these two models.");
      return begin(now, { ...entry, first, at: Date.now(), run: RUN });
    });
    return { ...started, asked } as never;
  },
});

const tryBoth = sequencer({ name: "budget-keeper-try", inputSchema: tryInput, outputSchema: answered })
  .step(start)
  .exitIf((begun) => begun.refused !== undefined)
  .map((begun) => begun.asked as TryInput)
  .parallel({
    from: answerOn("from"),
    to: answerOn("to"),
    asked: handler({ name: "budget-keeper-which", inputSchema: tryInput, outputSchema: whichTry, execute: ({ id, from, to }) => ({ id, from, to }) }),
  })
  .step(settle);
tryBoth.validate();

const show = defineView({
  scope: "user",
  description: "Budget Keeper's record: the budget, typed prices, blind tries and switches.",
  block: handler({ name: "budget-keeper-show", inputSchema: z.object({}), outputSchema: shownSchema, resources, execute: (_input, ctx) => readShown(ctx) as never }),
});
const prices = defineView({
  scope: "user",
  description: "The price list last fetched, or null while the one that came with the plugin is in use.",
  block: handler({ name: "budget-keeper-prices", inputSchema: z.object({}), outputSchema: z.object({ list: listSchema.nullable() }), resources: priceResources, execute: (_input, ctx) => ({ list: readList(ctx) }) as never }),
});
const catalog = defineView({
  scope: "user",
  description: "What models can do, as last fetched: published test scores and facts, or null before the first time.",
  block: handler({ name: "budget-keeper-catalog", inputSchema: z.object({}), outputSchema: z.object({ catalog: catalogSchema.nullable() }), resources: catalogResources, execute: (_input, ctx) => ({ catalog: readKeptCatalog(ctx) }) as never }),
});

const dayInput = z.object({ days: z.number().int().min(1).max(31) });
const days = defineView({
  scope: "user",
  description: "What each teammate used on each of the last `days` UTC days, by model and coding tool.",
  block: handler({
    name: "budget-keeper-days",
    inputSchema: dayInput,
    outputSchema: z.object({ days: z.array(z.object({ day: z.string(), worker: z.string(), bySource: z.array(z.any()) })) }),
    resources: usageResources,
    execute: async (input, ctx) => ({ days: await readDays(ctx, input.days, Date.now()) }) as never,
  }),
});

const waiting = defineView({
  scope: "user",
  description: "What waits on the user, as the count on Budget Keeper's tab: finished comparisons without a pick, and one for a budget passed this month and not seen yet.",
  block: handler({
    name: "budget-keeper-waiting",
    inputSchema: z.object({}),
    outputSchema: z.number(),
    resources: { ...resources, ...priceResources, ...usageResources },
    execute: async (_input, ctx) => {
      const at = Date.now();
      const kept = readShown(ctx);
      const ready = kept.tries.filter((one) => stateOf(one, at) === "ready").length;
      // The month is read only while passing the budget would be news.
      if (!overUnseen(kept, Infinity, at)) return ready;
      const days = daysThisMonth(at);
      const tries = triesUsage(kept.spent, days, at);
      const used = (await readDays(ctx, days, at)).map((one) => ({ ...one, gone: false }));
      const { usd } = spendOf(tries === null ? used : [...used, tries], pricesOf(kept.own, readList(ctx) ?? LISTED));
      return ready + (overUnseen(kept, usd, at) ? 1 : 0);
    },
  }),
});

export const createFlow = () =>
  defineFlow({
    kind: "budget-keeper",
    actions: { edit: { inputSchema: editInput, block: edit }, refresh: { inputSchema: z.object({}), block: refresh }, look: { inputSchema: z.object({}), block: look }, try: { inputSchema: tryInput, block: tryBoth } },
    views: { show, prices, catalog, days, waiting },
  })({ id: "budget-keeper" });
