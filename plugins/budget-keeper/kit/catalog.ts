/** What models can do, from OpenRouter's public list, which carries Artificial Analysis's and Design Arena's scores. The request is the same for everyone and carries nothing about the user. */
import { z } from "zod";
import { type Catalog, type Facts, type SourceId, WORKS, type WorkId } from "../ui/fit";
import { dayOf } from "../ui/rules";

const LIST = "https://openrouter.ai/api/v1/models";
const ABOUT = 400;
const listed = z.object({ data: z.array(z.unknown()) });
const score = z.number().finite().nullish().catch(null);
const model = z.object({
  // `:free` and `:batch` are other ways to buy a model, and `~` marks a name that moves from one to the next.
  id: z.string().max(200).regex(/^[^~:][^:]*$/),
  description: z.string().catch(""),
  created: z.number().positive().nullish().catch(null),
  context_length: z.number().positive().nullish().catch(null),
  architecture: z.object({ input_modalities: z.array(z.string().max(20)).max(10).catch([]), output_modalities: z.array(z.string()).catch([]) }),
  supported_parameters: z.array(z.string()).catch([]),
  benchmarks: z
    .object({
      artificial_analysis: z.record(score).nullish().catch(null),
      design_arena: z.array(z.object({ arena: z.string(), category: z.string(), elo: score }).nullable().catch(null)).nullish().catch(null),
    })
    .nullish()
    .catch(null),
});

/** The text models of the list's answer, each with the scores there are for it. */
export function readCatalog(answer: unknown, at: number): Catalog {
  const models: Facts[] = [];
  for (const row of listed.parse(answer).data) {
    const one = model.safeParse(row);
    if (!one.success || !one.data.architecture.output_modalities.includes("text")) continue;
    const { id, description, created, context_length: context, architecture, supported_parameters: takes, benchmarks } = one.data;
    const found: Record<SourceId, Map<string, number | null | undefined>> = {
      aa: new Map(Object.entries(benchmarks?.artificial_analysis ?? {})),
      da: new Map((benchmarks?.design_arena ?? []).flatMap((each) => (each === null ? [] : [[`${each.arena}/${each.category}`, each.elo] as const]))),
    };
    const scores: Partial<Record<WorkId, number>> = {};
    for (const work of WORKS) {
      const value = found[work.from].get(work.field);
      if (value != null) scores[work.id] = Math.round(value * 10) / 10;
    }
    models.push({
      id,
      about: description.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, ABOUT),
      added: created == null ? null : dayOf(created * 1000),
      context: context ?? null,
      reads: architecture.input_modalities.filter((kind) => kind !== "text"),
      tools: takes.includes("tools"),
      scores,
    });
  }
  if (!models.some((one) => Object.keys(one.scores).length > 0)) throw new Error("The list of test scores came back empty.");
  return { at, models };
}

export async function fetchCatalog(at: number): Promise<Catalog> {
  const answer = await fetch(LIST, { signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`OpenRouter's model list answered ${answer.status}.`);
  return readCatalog(await answer.json(), at);
}
