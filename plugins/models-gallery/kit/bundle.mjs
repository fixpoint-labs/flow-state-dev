// ../../plugins/models-gallery/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/models-gallery/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { describeModelRoute } from "@flow-state-dev/core/models";
import { z as z3 } from "zod";

// ../../plugins/models-gallery/ui/rules.ts
var WORKS = [
  { id: "overall", label: "Overall", from: "aa", field: "intelligence_index" },
  { id: "coding", label: "Coding", from: "aa", field: "coding_agent_index" },
  { id: "engineering", label: "Engineering", from: "aa", field: "engineering_index" },
  { id: "finance", label: "Finance and accounting", from: "aa", field: "finance_and_accounting_index" },
  { id: "strategy", label: "Strategy and operations", from: "aa", field: "strategy_and_ops_index" },
  { id: "economics", label: "Economics", from: "aa", field: "economics_index" },
  { id: "legal", label: "Legal", from: "aa", field: "legal_index" },
  { id: "health", label: "Health and medicine", from: "aa", field: "healthcare_and_medical_index" },
  { id: "security", label: "Security", from: "aa", field: "cyber_index" },
  { id: "languages", label: "Other languages", from: "aa", field: "multilingual_index" },
  { id: "websites", label: "Websites", from: "da", field: "models/website" },
  { id: "webapps", label: "Web apps", from: "da", field: "agents/webapps" },
  { id: "charts", label: "Charts", from: "da", field: "models/dataviz" },
  { id: "spreadsheets", label: "Spreadsheets", from: "da", field: "agents/spreadsheet" }
];
var ownKeyServes = ({ id, open, free }) => free === null && !(open && id.startsWith("openai/"));
var DAY = 864e5;
var FREE_STALE = DAY / 96;
var NEW = 14 * DAY;
var bare = (id) => id.replace(/^[^:/]+:/, "").replace(/:(?!free$).*$/, "").replace(/^.*\//, "").toLowerCase().replace(/\./g, "-");
var otherWay = (model, models) => models.find((one) => one.id === (model.free === null ? `${model.id}:free` : model.id.replace(/:free$/, "")));

// ../../plugins/models-gallery/kit/catalog.ts
import { z } from "zod";
var OPENROUTER = "https://openrouter.ai/api/v1/models?sort=top-weekly";
var VERCEL = "https://ai-gateway.vercel.sh/v1/models";
var KEEP_NOTHING = "https://openrouter.ai/api/v1/endpoints/zdr";
var providersOf = (id) => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
var ABOUT = 600;
var MOST_FREE = 60;
var listed = z.object({ data: z.array(z.unknown()) });
var ID = /^[\w.-]{1,60}\/[\w.-]{1,140}(:free)?$/;
var score = z.number().finite().nullish().catch(null);
var usd = z.string().transform(Number).pipe(z.number().finite());
var row = z.object({
  // `:batch` is another way to buy a model, and `~` marks a name that moves from one to the next.
  id: z.string().regex(ID),
  name: z.string().max(200),
  description: z.string().catch(""),
  created: z.number().positive().nullish().catch(null),
  expiration_date: z.string().max(40).nullish().catch(null),
  is_open_weight: z.boolean().nullish().catch(null),
  context_length: z.number().positive().nullish().catch(null),
  architecture: z.object({ input_modalities: z.array(z.string().max(20)).max(10).catch([]), output_modalities: z.array(z.string()) }),
  pricing: z.object({ prompt: usd, completion: usd }),
  supported_parameters: z.array(z.string()),
  benchmarks: z.object({
    artificial_analysis: z.record(score).nullish().catch(null),
    design_arena: z.array(z.object({ arena: z.string(), category: z.string(), elo: score }).nullable().catch(null)).nullish().catch(null)
  }).nullish().catch(null)
});
var perMillion = (price) => Number((price * 1e6).toPrecision(6));
function readCatalog(openrouter, vercel, at, known = /* @__PURE__ */ new Map()) {
  const gateway = listed.safeParse(vercel);
  const byName = new Map((gateway.success ? gateway.data.data : []).flatMap((one) => {
    const id = one?.id;
    return typeof id === "string" && ID.test(id) ? [[bare(id), id]] : [];
  }));
  const models = [];
  const places = { free: 0, priced: 0 };
  for (const each of listed.parse(openrouter).data) {
    const read = row.safeParse(each);
    if (!read.success) continue;
    const one = read.data;
    const { prompt, completion } = one.pricing;
    const isFree = one.id.endsWith(":free");
    if (one.architecture.output_modalities.join() !== "text" || !one.supported_parameters.includes("tools") || (isFree ? prompt !== 0 || completion !== 0 : prompt <= 0 || completion < 0)) continue;
    const found = {
      aa: new Map(Object.entries(one.benchmarks?.artificial_analysis ?? {})),
      da: new Map((one.benchmarks?.design_arena ?? []).flatMap((entry) => entry === null ? [] : [[`${entry.arena}/${entry.category}`, entry.elo]]))
    };
    const colon = one.name.indexOf(": ");
    models.push({
      id: one.id,
      name: (colon < 0 ? one.name : one.name.slice(colon + 2)).replace(/\s+/g, " "),
      maker: colon < 0 ? one.id.slice(0, one.id.indexOf("/")) : one.name.slice(0, colon),
      about: one.description.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, ABOUT),
      added: one.created == null ? null : one.created * 1e3,
      leaves: one.expiration_date ?? null,
      context: one.context_length ?? null,
      reads: one.architecture.input_modalities.filter((kind) => kind !== "text"),
      price: [perMillion(prompt), perMillion(completion)],
      used: ++places[isFree ? "free" : "priced"],
      open: one.is_open_weight === true,
      scores: Object.fromEntries(WORKS.flatMap((work) => {
        const value = found[work.from].get(work.field);
        return value == null ? [] : [[work.id, Math.round(value * 10) / 10]];
      })),
      vercel: byName.get(bare(one.id)) ?? null,
      free: isFree ? known.get(one.id) ?? { up: null, keepsNothing: false } : null
    });
  }
  for (const [at2, one] of models.entries()) {
    if (one.free === null || Object.keys(one.scores).length > 0) continue;
    models[at2] = { ...one, scores: otherWay(one, models)?.scores ?? {} };
  }
  if (models.length === 0) throw new Error("OpenRouter's list came back empty.");
  return { at, vercelRead: byName.size > 0, models };
}
async function get(url) {
  const answer = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(2e4) });
  if (!answer.ok) throw new Error(`${new URL(url).hostname} answered ${answer.status}.`);
  return answer.json();
}
var served = z.object({ data: z.object({ endpoints: z.array(z.object({ tag: z.string(), uptime_last_30m: z.number().min(0).max(100).nullish().catch(null) })) }) });
var keepNothing = z.object({ data: z.array(z.object({ model_id: z.string(), tag: z.string() })) });
function readFree(id, providers, keepers) {
  const read = served.safeParse(providers);
  if (!read.success) return { up: null, keepsNothing: false };
  const { endpoints } = read.data.data;
  if (endpoints.length === 0) return { up: 0, keepsNothing: false };
  const list = keepNothing.safeParse(keepers);
  const tags = new Set(list.success ? list.data.data.filter((one) => one.model_id === id).map((one) => one.tag) : []);
  const ups = endpoints.flatMap((one) => one.uptime_last_30m ?? []);
  return { up: ups.length === 0 ? null : Math.round(Math.max(...ups)), keepsNothing: endpoints.every((one) => tags.has(one.tag)) };
}
async function fetchCatalog(at) {
  const [openrouter, vercel, keepers] = await Promise.all([get(OPENROUTER), get(VERCEL).catch(() => null), get(KEEP_NOTHING).catch(() => null)]);
  const free = readCatalog(openrouter, vercel, at).models.filter((one) => one.free !== null).slice(0, MOST_FREE);
  const known = await Promise.all(free.map(async ({ id }) => [id, readFree(id, await get(providersOf(id)).catch(() => null), keepers)]));
  return readCatalog(openrouter, vercel, at, new Map(known));
}

// ../../plugins/models-gallery/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { z as z2 } from "zod";
var modelSchema = z2.object({
  id: z2.string(),
  name: z2.string(),
  maker: z2.string(),
  about: z2.string(),
  added: z2.number().nullable(),
  leaves: z2.string().nullable(),
  context: z2.number().nullable(),
  reads: z2.array(z2.string()),
  price: z2.tuple([z2.number(), z2.number()]),
  used: z2.number(),
  open: z2.boolean(),
  scores: z2.record(z2.number()),
  vercel: z2.string().nullable(),
  free: z2.object({ up: z2.number().nullable(), keepsNothing: z2.boolean() }).nullable()
});
var catalogSchema = z2.object({ at: z2.number(), vercelRead: z2.boolean(), models: z2.array(modelSchema) });
var resources = {
  modelsGalleryCatalog: defineResource({ ref: "models-gallery/catalog", scope: "user", flowIsolation: false, stateSchema: z2.object({ catalog: catalogSchema.nullable().default(null) }), default: { catalog: null } })
};
var refOf = (ctx) => ctx.resources.modelsGalleryCatalog;
var readKept = (ctx) => refOf(ctx).state.catalog;
var keep = (ctx, catalog) => refOf(ctx).setState({ catalog });

// ../../plugins/models-gallery/kit/flow.ts
var refresh = handler({
  name: "models-gallery-refresh",
  inputSchema: z3.object({}),
  // The list is long and the view has it, so this answers only when.
  outputSchema: z3.object({ at: z3.number() }),
  resources,
  execute: async (_input, ctx) => {
    const found = await fetchCatalog(Date.now());
    await keep(ctx, found);
    return { at: found.at };
  }
});
function servedBy(model, vercelRead, { order, first }) {
  const own = ownKeyServes(model);
  const route = (routeOrder) => describeModelRoute(model.id, process.env, { routeOrder, routeFirst: first });
  const gateways = order.filter((one) => model.free === null ? one !== "direct" : one === "openrouter");
  for (const routeOrder of own ? [order] : gateways.map((one) => [one])) {
    const found = route(routeOrder);
    if (!found.available) continue;
    const asked = route(order);
    const ahead = !own && asked.available && asked.via !== found.via ? { first: routeOrder[0] } : {};
    if (found.via !== "Vercel AI Gateway") return { via: found.via, id: model.id, ...ahead };
    if (!vercelRead) return { via: found.via, id: null, unread: true };
    return { via: found.via, id: model.vercel, ...model.vercel === null ? {} : ahead };
  }
  return { via: null, id: null };
}
var account = z3.enum(["direct", "openrouter", "vercel"]);
var showInput = z3.object({ order: z3.array(account).min(1).default(["direct", "openrouter", "vercel"]), first: z3.record(account).default({}) });
var shownSchema = z3.object({ catalog: catalogSchema.extend({ models: z3.array(modelSchema.extend({ served: z3.object({ via: z3.string().nullable(), id: z3.string().nullable(), unread: z3.literal(true).optional(), first: account.optional() }) })) }).nullable() });
var show = defineView({
  scope: "user",
  description: "The models a teammate could run on, as last fetched, and which of this machine's accounts would serve each. Null before the first time.",
  block: handler({
    name: "models-gallery-show",
    inputSchema: showInput,
    outputSchema: shownSchema,
    resources,
    execute: (accounts, ctx) => {
      const kept = readKept(ctx);
      return { catalog: kept === null ? null : { ...kept, models: kept.models.map((one) => ({ ...one, served: servedBy(one, kept.vercelRead, accounts) })) } };
    }
  })
});
var createFlow = () => defineFlow({ kind: "models-gallery", actions: { refresh: { inputSchema: z3.object({}), block: refresh } }, views: { show } })({ id: "models-gallery" });

// ../../plugins/models-gallery/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "models-gallery",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "models-gallery": { title: "Models Gallery", icon: "library", entry: ui("main-page.tsx") } }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
