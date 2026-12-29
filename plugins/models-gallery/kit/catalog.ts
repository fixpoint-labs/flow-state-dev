/** The public lists the gallery is made of. Neither needs a key, and the requests are the same for everyone: they carry nothing about the user. */
import { z } from "zod";
import { bare, type Catalog, type Model, type SourceId, WORKS } from "../ui/rules";

/** Sorted by how much each model was used last week, so its place is its rank. */
const OPENROUTER = "https://openrouter.ai/api/v1/models?sort=top-weekly";
/** Vercel's gateway spells some makers its own way, so its ids are needed where it is the only account with a key. */
const VERCEL = "https://ai-gateway.vercel.sh/v1/models";
const ABOUT = 600;

const listed = z.object({ data: z.array(z.unknown()) });
// It is saved as a setting, so nothing but `maker/model` gets through.
const ID = /^[\w.-]{1,60}\/[\w.-]{1,140}$/;
const score = z.number().finite().nullish().catch(null);
const usd = z.string().transform(Number).pipe(z.number().finite());
const row = z.object({
  // `:free` and `:batch` are other ways to buy a model, and `~` marks a name that moves from one to the next.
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

/** The models of the two answers a teammate can run on: they write text, take tools, and have a price of their own. */
export function readCatalog(openrouter: unknown, vercel: unknown, at: number): Catalog {
  const gateway = listed.safeParse(vercel);
  const byName = new Map((gateway.success ? gateway.data.data : []).flatMap((one) => {
    const id = (one as { id?: unknown } | null)?.id;
    return typeof id === "string" && ID.test(id) ? [[bare(id), id] as const] : [];
  }));
  const models: Model[] = [];
  for (const each of listed.parse(openrouter).data) {
    const read = row.safeParse(each);
    if (!read.success) continue;
    const one = read.data;
    const { prompt, completion } = one.pricing;
    // A router that picks a model for you has no price of its own.
    if (one.architecture.output_modalities.join() !== "text" || !one.supported_parameters.includes("tools") || prompt <= 0 || completion < 0) continue;
    const found: Record<SourceId, Map<string, number | null | undefined>> = {
      aa: new Map(Object.entries(one.benchmarks?.artificial_analysis ?? {})),
      da: new Map((one.benchmarks?.design_arena ?? []).flatMap((entry) => (entry === null ? [] : [[`${entry.arena}/${entry.category}`, entry.elo] as const]))),
    };
    const colon = one.name.indexOf(": ");
    models.push({
      id: one.id,
      name: colon < 0 ? one.name : one.name.slice(colon + 2),
      maker: colon < 0 ? one.id.slice(0, one.id.indexOf("/")) : one.name.slice(0, colon),
      about: one.description.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, ABOUT),
      added: one.created == null ? null : one.created * 1000,
      leaves: one.expiration_date ?? null,
      context: one.context_length ?? null,
      reads: one.architecture.input_modalities.filter((kind) => kind !== "text"),
      price: [perMillion(prompt), perMillion(completion)],
      used: models.length + 1,
      open: one.is_open_weight === true,
      scores: Object.fromEntries(WORKS.flatMap((work) => {
        const value = found[work.from].get(work.field);
        return value == null ? [] : [[work.id, Math.round(value * 10) / 10]];
      })),
      vercel: byName.get(bare(one.id)) ?? null,
    });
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

export async function fetchCatalog(at: number): Promise<Catalog> {
  const [openrouter, vercel] = await Promise.all([get(OPENROUTER), get(VERCEL).catch(() => null)]);
  return readCatalog(openrouter, vercel, at);
}
