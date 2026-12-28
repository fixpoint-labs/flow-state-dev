/** The gallery's flow: `show` is the list as last fetched, with who would serve each model here, and `refresh` fetches it again. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { describeModelRoute } from "@flow-state-dev/core/models";
import { z } from "zod";
import type { Model, Served } from "../ui/rules";
import { fetchCatalog } from "./catalog";
import { catalogSchema, keep, modelSchema, readKept, resources } from "./store";

const refresh = handler({
  name: "models-gallery-refresh",
  inputSchema: z.object({}),
  // The list is long and the view has it, so this answers only when.
  outputSchema: z.object({ at: z.number() }),
  resources,
  execute: async (_input, ctx) => {
    const found = await fetchCatalog(Date.now());
    await keep(ctx, found);
    return { at: found.at };
  },
});

/** Who serves `model` with the keys this machine has, and the id it goes by there. Names only: a key is never read out. */
function servedBy(model: Model, vercelRead: boolean, order: readonly string[]): Served {
  const route = describeModelRoute(model.id, process.env, order);
  if (!route.available) return { via: null, id: null };
  if (route.via !== "Vercel AI Gateway" || !vercelRead) return { via: route.via, id: model.id };
  return { via: route.via, id: model.vercel };
}

const showInput = z.object({ order: z.array(z.enum(["direct", "openrouter", "vercel"])).min(1).default(["direct", "openrouter", "vercel"]) });
const shownSchema = z.object({ catalog: catalogSchema.extend({ models: z.array(modelSchema.extend({ served: z.object({ via: z.string().nullable(), id: z.string().nullable() }) })) }).nullable() });
const show = defineView({
  scope: "user",
  description: "The models a teammate could run on, as last fetched, and which of this machine's accounts would serve each. Null before the first time.",
  block: handler({
    name: "models-gallery-show",
    inputSchema: showInput,
    outputSchema: shownSchema,
    resources,
    execute: ({ order }, ctx) => {
      const kept = readKept(ctx);
      return { catalog: kept === null ? null : { ...kept, models: kept.models.map((one) => ({ ...one, served: servedBy(one, kept.vercelRead, order) })) } } as never;
    },
  }),
});

export const createFlow = () =>
  defineFlow({ kind: "models-gallery", actions: { refresh: { inputSchema: z.object({}), block: refresh } }, views: { show } })({ id: "models-gallery" });
