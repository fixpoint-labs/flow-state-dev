/** The gallery's flow: `show` is the list as last fetched, with who would serve each model here, and `refresh` fetches it again. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { describeModelRoute } from "@flow-state-dev/core/models";
import { z } from "zod";
import { type Account, type Model, ownKeyServes, type Served } from "../ui/rules";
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
function servedBy(model: Model, vercelRead: boolean, { order, first }: z.infer<typeof showInput>): Served {
  const own = ownKeyServes(model);
  const route = (routeOrder: readonly string[]) => describeModelRoute(model.id, process.env, { routeOrder, routeFirst: first });
  const gateways = order.filter((one) => (model.free === null ? one !== "direct" : one === "openrouter"));
  for (const routeOrder of own ? [order] : gateways.map((one) => [one])) {
    const found = route(routeOrder);
    if (!found.available) continue;
    // Another account that can't run it would be asked before this gateway: the settings must name the gateway first.
    const asked = route(order);
    const ahead = !own && asked.available && asked.via !== found.via ? { first: routeOrder[0] as Account } : {};
    if (found.via !== "Vercel AI Gateway") return { via: found.via, id: model.id, ...ahead };
    // Without Vercel's list, whether it serves this model isn't known, and a guess would be kept for a day.
    if (!vercelRead) return { via: found.via, id: null, unread: true };
    return { via: found.via, id: model.vercel, ...(model.vercel === null ? {} : ahead) };
  }
  return { via: null, id: null };
}

const account = z.enum(["direct", "openrouter", "vercel"]);
/** The accounts in the order Settings has them, and the one it asks first for a model. */
const showInput = z.object({ order: z.array(account).min(1).default(["direct", "openrouter", "vercel"]), first: z.record(account).default({}) });
const shownSchema = z.object({ catalog: catalogSchema.extend({ models: z.array(modelSchema.extend({ served: z.object({ via: z.string().nullable(), id: z.string().nullable(), unread: z.literal(true).optional(), first: account.optional() }) })) }).nullable() });
const show = defineView({
  scope: "user",
  description: "The models a teammate could run on, as last fetched, and which of this machine's accounts would serve each. Null before the first time.",
  block: handler({
    name: "models-gallery-show",
    inputSchema: showInput,
    outputSchema: shownSchema,
    resources,
    execute: (accounts, ctx) => {
      const kept = readKept(ctx);
      return { catalog: kept === null ? null : { ...kept, models: kept.models.map((one) => ({ ...one, served: servedBy(one, kept.vercelRead, accounts) })) } } as never;
    },
  }),
});

export const createFlow = () =>
  defineFlow({ kind: "models-gallery", actions: { refresh: { inputSchema: z.object({}), block: refresh } }, views: { show } })({ id: "models-gallery" });
