/** The public lists the gallery is made of. Neither needs a key, and the requests are the same for everyone: they carry nothing about the user. */
import { z } from "zod";
import { bare, type Catalog, type Free, type Model, otherWay, type SourceId, WORKS } from "../ui/rules";

/** Sorted by how much each model was used last week, so its place is its rank. */
const OPENROUTER = "https://openrouter.ai/api/v1/models?sort=top-weekly";
/** Vercel's gateway spells some makers its own way, so its ids are needed where it is the only account with a key. */
const VERCEL = "https://ai-gateway.vercel.sh/v1/models";
/** The providers that keep nothing they are sent, one entry for each model they serve. */
const KEEP_NOTHING = "https://openrouter.ai/api/v1/endpoints/zdr";
/** Who serves one model, and how much each was up lately. */
const providersOf = (id: string) => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
const ABOUT = 600;
/** Each free model is one more request, so a list that grew without end doesn't send them all. */
const MOST_FREE = 60;

const listed = z.object({ data: z.array(z.unknown()) });
// It is saved as a setting and asked for by address, so nothing but `maker/model` gets through, or that model's free version.
const ID = /^[\w.-]{1,60}\/[\w.-]{1,140}(:free)?$/;
const score = z.number().finite().nullish().catch(null);
const usd = z.string().transform(Number).pipe(z.number().finite());
const row = z.object({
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
  benchmarks: z
    .object({
      artificial_analysis: z.record(score).nullish().catch(null),
      design_arena: z.array(z.object({ arena: z.string(), category: z.string(), elo: score }).nullable().catch(null)).nullish().catch(null),
    })
    .nullish()
    .catch(null),
});

const perMillion = (price: number) => Number((price * 1e6).toPrecision(6));

/** The models of the two answers a teammate can run on: they write text, take tools, and have a price of their own or are free. `known` is what was asked about the free ones. */
export function readCatalog(openrouter: unknown, vercel: unknown, at: number, known: ReadonlyMap<string, Free> = new Map()): Catalog {
  const gateway = listed.safeParse(vercel);
  const byName = new Map((gateway.success ? gateway.data.data : []).flatMap((one) => {
    const id = (one as { id?: unknown } | null)?.id;
    return typeof id === "string" && ID.test(id) ? [[bare(id), id] as const] : [];
  }));
  const models: Model[] = [];
  const places = { free: 0, priced: 0 };
  for (const each of listed.parse(openrouter).data) {
    const read = row.safeParse(each);
    if (!read.success) continue;
    const one = read.data;
    const { prompt, completion } = one.pricing;
    const isFree = one.id.endsWith(":free");
    // A router that picks a model for you has no price of its own, and isn't a free model either.
    if (one.architecture.output_modalities.join() !== "text" || !one.supported_parameters.includes("tools") || (isFree ? prompt !== 0 || completion !== 0 : prompt <= 0 || completion < 0)) continue;
    const found: Record<SourceId, Map<string, number | null | undefined>> = {
      aa: new Map(Object.entries(one.benchmarks?.artificial_analysis ?? {})),
      da: new Map((one.benchmarks?.design_arena ?? []).flatMap((entry) => (entry === null ? [] : [[`${entry.arena}/${entry.category}`, entry.elo] as const]))),
    };
    const colon = one.name.indexOf(": ");
    models.push({
      id: one.id,
      name: (colon < 0 ? one.name : one.name.slice(colon + 2)).replace(/\s+/g, " "),
      maker: colon < 0 ? one.id.slice(0, one.id.indexOf("/")) : one.name.slice(0, colon),
      about: one.description.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, ABOUT),
      added: one.created == null ? null : one.created * 1000,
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
      free: isFree ? (known.get(one.id) ?? { up: null, keepsNothing: false }) : null,
    });
  }
  // The list scores most models only where they have a price. The free version is the same model.
  for (const [at, one] of models.entries()) {
    if (one.free === null || Object.keys(one.scores).length > 0) continue;
    models[at] = { ...one, scores: otherWay(one, models)?.scores ?? {} };
  }
  if (models.length === 0) throw new Error("OpenRouter's list came back empty.");
  return { at, vercelRead: byName.size > 0, models };
}

async function get(url: string): Promise<unknown> {
  // Neither list redirects, so one that starts to can't send this server to an address of its choosing.
  const answer = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`${new URL(url).hostname} answered ${answer.status}.`);
  return answer.json();
}

const served = z.object({ data: z.object({ endpoints: z.array(z.object({ tag: z.string(), uptime_last_30m: z.number().min(0).max(100).nullish().catch(null) })) }) });
const keepNothing = z.object({ data: z.array(z.object({ model_id: z.string(), tag: z.string() })) });

/** How one free model is doing. Nothing it says is a guess: what OpenRouter leaves out stays unknown. */
export function readFree(id: string, providers: unknown, keepers: unknown): Free {
  const read = served.safeParse(providers);
  if (!read.success) return { up: null, keepsNothing: false };
  const { endpoints } = read.data.data;
  if (endpoints.length === 0) return { up: 0, keepsNothing: false };
  const list = keepNothing.safeParse(keepers);
  const tags = new Set(list.success ? list.data.data.filter((one) => one.model_id === id).map((one) => one.tag) : []);
  // OpenRouter goes on to the next provider when one fails, so the best of them is what a call gets.
  const ups = endpoints.flatMap((one) => one.uptime_last_30m ?? []);
  return { up: ups.length === 0 ? null : Math.round(Math.max(...ups)), keepsNothing: endpoints.every((one) => tags.has(one.tag)) };
}

export async function fetchCatalog(at: number): Promise<Catalog> {
  const [openrouter, vercel, keepers] = await Promise.all([get(OPENROUTER), get(VERCEL).catch(() => null), get(KEEP_NOTHING).catch(() => null)]);
  const free = readCatalog(openrouter, vercel, at).models.filter((one) => one.free !== null).slice(0, MOST_FREE);
  const known = await Promise.all(free.map(async ({ id }) => [id, readFree(id, await get(providersOf(id)).catch(() => null), keepers)] as const));
  return readCatalog(openrouter, vercel, at, new Map(known));
}
