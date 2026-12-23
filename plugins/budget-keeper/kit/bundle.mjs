// ../../plugins/budget-keeper/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/budget-keeper/kit/flow.ts
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { z as z3 } from "zod";

// ../../plugins/budget-keeper/ui/rules.ts
var EMPTY = { budget: null, own: {}, tries: [], spent: [], switches: [], version: 0 };
var MOST_TRIES = 20;
var LONGEST = { job: 4e3, answer: 12e3, instructions: 4e4 };
var LOST_AFTER = 5 * 6e4;
var KEPT_DAYS = 90;
var Refused = class extends Error {
};
var dayOf = (at) => new Date(at).toISOString().slice(0, 10);
var plainId = (model2) => model2.toLowerCase().replace(/^[a-z-]+:(?=.*\/)/, "").replace(/\./g, "-").replace(/-20\d{6}$/, "");
var sameModel = (a, b) => plainId(a) === plainId(b);
function modelName(model2) {
  const words = model2.slice(model2.lastIndexOf("/") + 1).replace(/-20\d{6}$/, "").split("-");
  const named = words[0]?.toLowerCase() === "claude" && words.length > 1 ? words.slice(1) : words;
  return named.map((word) => /^(gpt|glm)$/i.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)).join(" ").replace(/(\d) (\d)/g, "$1.$2");
}
var tokensOf = ({ input, output }) => input + output;
function stateOf(one, at) {
  if (one.failed !== null) return "failed";
  if (one.answers !== null) return one.pick === null ? "ready" : "judged";
  return at - one.at > LOST_AFTER ? "failed" : "running";
}
var oneLine = (text) => text.trim().replace(/\s+/g, " ");
var sameSwitch = (a, b) => a.worker === b.worker && a.from === b.from && a.to.join(" ") === b.to.join(" ");
function apply(now, edit2, at = Date.now()) {
  const next = change(now, edit2, at);
  return { ...next, version: now.version + 1 };
}
function change(now, edit2, at) {
  switch (edit2.do) {
    case "budget":
      if (edit2.usd !== null && !(edit2.usd > 0 && edit2.usd <= 1e6)) throw new Refused("A budget is an amount above $0.");
      return { ...now, budget: edit2.usd };
    case "price": {
      const id2 = plainId(edit2.model);
      const { [id2]: _was, ...others } = now.own;
      if (edit2.price === null) return { ...now, own: others };
      if (edit2.price.some((one) => !(one >= 0 && one <= 1e4))) throw new Refused("A price is $0 or more for a million tokens.");
      return { ...now, own: { ...others, [id2]: edit2.price } };
    }
    case "pick": {
      const found = now.tries.find((one) => one.id === edit2.id);
      if (found === void 0) throw new Refused("That comparison is gone. Start another.");
      if (found.answers === null) throw new Refused("Both answers aren't in yet.");
      if (found.pick !== null) return now;
      return { ...now, tries: now.tries.map((one) => one === found ? { ...one, pick: edit2.pick } : one) };
    }
    case "drop":
      if (now.tries.some((one) => one.id === edit2.id && stateOf(one, at) === "running")) throw new Refused("That comparison is still running.");
      return { ...now, tries: now.tries.filter((one) => one.id !== edit2.id) };
    case "switched": {
      const { worker, from, to } = edit2.change;
      const was = now.switches.find((one) => one.worker === worker);
      const next = was !== void 0 && was.to.some((one) => sameModel(one, from)) ? { ...was, to: [...was.to.filter((one) => !sameModel(one, to)), to].slice(-20) } : { worker, from, to: [to] };
      return { ...now, switches: [...now.switches.filter((one) => one !== was), next].slice(-100) };
    }
    case "unswitched":
      return { ...now, switches: now.switches.filter((one) => !sameSwitch(one, edit2.undone)) };
  }
}
function begin(now, asked) {
  const job = asked.job.trim();
  if (job === "") throw new Refused("Say what the job is first.");
  if (job.length > LONGEST.job) throw new Refused(`That job is too long. Keep it under ${LONGEST.job.toLocaleString("en-US")} characters.`);
  if (sameModel(asked.from, asked.to)) throw new Refused("Pick two different models.");
  if (now.tries.some((one) => stateOf(one, asked.at) === "running")) throw new Refused("Another comparison is still running. Wait for it to finish.");
  const started = { ...asked, name: oneLine(asked.name), job, answers: null, used: { from: null, to: null }, counted: null, failed: null, pick: null };
  const oldest = now.tries.length < MOST_TRIES ? void 0 : now.tries.find((one) => stateOf(one, asked.at) !== "ready");
  if (oldest === void 0 && now.tries.length >= MOST_TRIES) throw new Refused(`${MOST_TRIES} comparisons still wait for your pick. Judge one first.`);
  return { ...now, tries: [...now.tries.filter((one) => one !== oldest), started], version: now.version + 1 };
}
function finish(now, id2, came, at) {
  const found = now.tries.find((one) => one.id === id2);
  const spent = [...now.spent.filter((one) => one.day >= dayOf(at - KEPT_DAYS * 864e5))];
  if (found !== void 0) {
    for (const side2 of ["from", "to"]) {
      const used = came.used[side2];
      if (used === null) continue;
      const day = dayOf(at);
      const model2 = found[side2];
      const was = spent.findIndex((one) => one.day === day && one.model === model2);
      if (was < 0) spent.push({ day, model: model2, ...used });
      else spent[was] = { day, model: model2, input: spent[was].input + used.input, output: spent[was].output + used.output };
    }
  }
  const silent = ["from", "to"].filter((side2) => (came.answers[side2] ?? "").trim() === "");
  const failed = silent.length === 0 ? null : `${silent.map((side2) => modelName(found?.[side2] ?? "")).join(" and ")} didn't answer.${came.why === null ? "" : ` ${oneLine(came.why).slice(0, 200)}`}`;
  const cut = (text) => text.length <= LONGEST.answer ? text : `${text.slice(0, LONGEST.answer)}

(The rest was too long to keep.)`;
  return {
    ...now,
    spent,
    version: now.version + 1,
    tries: now.tries.map((one) => one !== found ? one : { ...one, used: came.used, counted: dayOf(at), failed, answers: failed === null ? { from: cut(came.answers.from), to: cut(came.answers.to) } : null })
  };
}
function shown(now) {
  const blind = now.tries.filter((one) => one.answers !== null && one.pick === null);
  const hidden = (day, model2, part) => blind.filter((one) => one.counted === day).reduce((sum, one) => sum + (one.from === model2 ? one.used.from?.[part] ?? 0 : 0) + (one.to === model2 ? one.used.to?.[part] ?? 0 : 0), 0);
  return {
    ...now,
    spent: now.spent.map((one) => ({ ...one, input: one.input - hidden(one.day, one.model, "input"), output: one.output - hidden(one.day, one.model, "output") })).filter((one) => tokensOf(one) > 0),
    tries: now.tries.map(({ counted: _day, ...one }) => ({
      ...one,
      first: one.pick === null ? null : one.first,
      used: one.pick === null ? null : one.used,
      answers: one.answers === null ? null : one.first === "from" ? [one.answers.from, one.answers.to] : [one.answers.to, one.answers.from]
    }))
  };
}

// ../../plugins/budget-keeper/kit/prices.ts
import { z } from "zod";
var LIST = "https://ai-gateway.vercel.sh/v1/models";
var amount = z.coerce.number().finite().nonnegative();
var listed = z.object({ data: z.array(z.unknown()) });
var model = z.object({ id: z.string().max(200), type: z.literal("language"), pricing: z.object({ input: amount, output: amount }) });
var million = (usd) => Number((usd * 1e6).toPrecision(6));
function readPrices(answer, at) {
  const prices2 = {};
  for (const row of listed.parse(answer).data) {
    const one = model.safeParse(row);
    if (!one.success || /-(batch|fast)$/.test(one.data.id)) continue;
    const { input, output } = one.data.pricing;
    if (input > 0 || output > 0) prices2[one.data.id] = [million(input), million(output)];
  }
  if (Object.keys(prices2).length === 0) throw new Error("The price list came back empty.");
  return { on: dayOf(at), prices: prices2 };
}
async function fetchPrices(at) {
  const answer = await fetch(LIST, { signal: AbortSignal.timeout(15e3) });
  if (!answer.ok) throw new Error(`The price list answered ${answer.status}.`);
  return readPrices(await answer.json(), at);
}

// ../../plugins/budget-keeper/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { z as z2 } from "zod";
var id = z2.string().min(1).max(200);
var price = z2.tuple([z2.number(), z2.number()]);
var tokens = z2.object({ input: z2.number(), output: z2.number() });
var side = z2.enum(["from", "to"]);
var choice = z2.enum(["first", "second", "same"]);
var move = z2.object({ worker: id, from: id, to: id });
var switched = z2.object({ worker: id, from: id, to: z2.array(id).max(20) });
var askedSchema = z2.object({ id, worker: id, name: z2.string().max(200), job: z2.string(), from: id, to: id });
var trySchema = askedSchema.extend({
  first: side,
  at: z2.number(),
  answers: z2.object({ from: z2.string(), to: z2.string() }).nullable(),
  used: z2.object({ from: tokens.nullable(), to: tokens.nullable() }),
  counted: z2.string().nullable(),
  failed: z2.string().nullable(),
  pick: choice.nullable()
});
var keptSchema = z2.object({
  budget: z2.number().nullable(),
  own: z2.record(price),
  tries: z2.array(trySchema),
  spent: z2.array(tokens.extend({ day: z2.string(), model: z2.string() })),
  switches: z2.array(switched),
  version: z2.number()
});
var shownSchema = keptSchema.extend({
  tries: z2.array(trySchema.omit({ counted: true }).extend({ first: side.nullable(), answers: z2.tuple([z2.string(), z2.string()]).nullable(), used: trySchema.shape.used.nullable() }))
});
var listSchema = z2.object({ on: z2.string(), prices: z2.record(price) });
var editSchema = z2.discriminatedUnion("do", [
  z2.object({ do: z2.literal("budget"), usd: z2.number().nullable() }),
  z2.object({ do: z2.literal("price"), model: id, price: price.nullable() }),
  z2.object({ do: z2.literal("pick"), id, pick: choice }),
  z2.object({ do: z2.literal("drop"), id }),
  z2.object({ do: z2.literal("switched"), change: move }),
  z2.object({ do: z2.literal("unswitched"), undone: switched })
]);
var scope = { scope: "user", flowIsolation: false };
var resources = {
  budgetKeeper: defineResource({ ...scope, stateSchema: keptSchema, default: EMPTY })
};
var priceResources = {
  budgetKeeperPrices: defineResource({ ...scope, stateSchema: z2.object({ list: listSchema.nullable() }), default: { list: null } })
};
var recordOf = (ctx) => ctx.resources.budgetKeeper;
var pricesRef = (ctx) => ctx.resources.budgetKeeperPrices;
var readShown = (ctx) => shown(recordOf(ctx).state);
var readList = (ctx) => pricesRef(ctx).state.list;
var keepList = (ctx, list) => pricesRef(ctx).setState({ list });
async function keep(ctx, change2) {
  const once = (now) => {
    try {
      const next = change2(now);
      return { state: next, result: { shown: shown(next) } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { shown: shown(now), refused: error.message } };
    }
  };
  return await retryOnConflict(() => updateStateWith(recordOf(ctx), once));
}

// ../../plugins/budget-keeper/kit/flow.ts
var answered = z3.object({ shown: shownSchema, refused: z3.string().optional() });
var editInput = z3.object({ edit: editSchema });
var edit = handler({
  name: "budget-keeper-edit",
  inputSchema: editInput,
  outputSchema: answered,
  resources,
  execute: async (input, ctx) => await keep(ctx, (now) => apply(now, input.edit))
});
var refresh = handler({
  name: "budget-keeper-refresh",
  inputSchema: z3.object({}),
  outputSchema: listSchema,
  resources: priceResources,
  execute: async (_input, ctx) => {
    const list = await fetchPrices(Date.now());
    await keepList(ctx, list);
    return list;
  }
});
var tryInput = askedSchema.extend({ instructions: z3.string().transform((text) => text.slice(0, LONGEST.instructions)) });
var oneAnswer = z3.object({ text: z3.string().nullable(), why: z3.string().nullable() });
var NO_TOOLS = "You have no tools or files here, and this is the only message you will get. Do the whole job in this one reply, from the words you were given. Don't ask questions back.";
var answerOn = (side2) => sequencer({ name: `budget-keeper-${side2}`, inputSchema: tryInput }).step(
  generator({
    name: `budget-keeper-answer-${side2}`,
    inputSchema: tryInput,
    model: (input) => input[side2],
    prompt: (input) => `${input.instructions}

${NO_TOOLS}`,
    user: (input) => input.job,
    itemVisibility: { client: false, history: false }
  })
).map((text) => ({ text: String(text), why: null })).rescue([
  {
    block: handler({
      name: `budget-keeper-silent-${side2}`,
      inputSchema: z3.any(),
      outputSchema: oneAnswer,
      execute: (failed) => ({ text: null, why: whyOf(failed) })
    })
  }
]);
function whyOf(failed) {
  const error = failed?.error ?? failed;
  const message = error?.message;
  return typeof message === "string" ? message : null;
}
function usedBy(ctx, model2) {
  const id2 = plainId(model2);
  const found = Object.entries(ctx.request.tokenUsage.byModel).find(([called]) => plainId(called) === id2)?.[1];
  return found === void 0 ? null : { input: found.prompt, output: found.completion };
}
var settle = handler({
  name: "budget-keeper-settle",
  inputSchema: z3.object({ from: oneAnswer, to: oneAnswer, asked: tryInput }),
  outputSchema: answered,
  resources,
  execute: async ({ from, to, asked }, ctx) => {
    const used = { from: usedBy(ctx, asked.from), to: usedBy(ctx, asked.to) };
    return await keep(ctx, (now) => finish(now, asked.id, { answers: { from: from.text, to: to.text }, used, why: from.why ?? to.why }, Date.now()));
  }
});
var start = handler({
  name: "budget-keeper-start",
  inputSchema: tryInput,
  outputSchema: answered.extend({ asked: tryInput }),
  resources,
  execute: async (asked, ctx) => {
    const { instructions: _kept, ...entry } = asked;
    const first = crypto.getRandomValues(new Uint8Array(1))[0] % 2 === 0 ? "from" : "to";
    return { ...await keep(ctx, (now) => begin(now, { ...entry, first, at: Date.now() })), asked };
  }
});
var tryBoth = sequencer({ name: "budget-keeper-try", inputSchema: tryInput }).step(start).exitIf((begun) => begun.refused !== void 0).map((begun) => begun.asked).parallel({
  from: answerOn("from"),
  to: answerOn("to"),
  asked: handler({ name: "budget-keeper-asked", inputSchema: tryInput, outputSchema: tryInput, execute: (asked) => ({ ...asked }) })
}).step(settle);
var show = defineView({
  scope: "user",
  description: "Budget Keeper's record: the budget, typed prices, blind tries and switches.",
  block: handler({ name: "budget-keeper-show", inputSchema: z3.object({}), outputSchema: shownSchema, resources, execute: (_input, ctx) => readShown(ctx) })
});
var prices = defineView({
  scope: "user",
  description: "The price list last fetched, or null while the one that came with the plugin is in use.",
  block: handler({ name: "budget-keeper-prices", inputSchema: z3.object({}), outputSchema: z3.object({ list: listSchema.nullable() }), resources: priceResources, execute: (_input, ctx) => ({ list: readList(ctx) }) })
});
var createFlow = () => defineFlow({
  kind: "budget-keeper",
  actions: { edit: { inputSchema: editInput, block: edit }, refresh: { inputSchema: z3.object({}), block: refresh }, try: { inputSchema: tryInput, block: tryBoth } },
  views: { show, prices }
})({ id: "budget-keeper" });

// ../../plugins/budget-keeper/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "budget-keeper",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/budget-keeper": { opens: "budget-keeper/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "budget-keeper/main": { title: "Budget Keeper", entry: ui("main-sheet.tsx") } }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
