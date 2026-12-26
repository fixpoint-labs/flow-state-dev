/** Today's list prices, from the AI Gateway's public list. The request carries nothing about the user, and only when they ask for it. */
import { z } from "zod";
import { dayOf, type LongPrice, type Price, type PriceList } from "../ui/rules";

const LIST = "https://ai-gateway.vercel.sh/v1/models";
const amount = z.coerce.number().finite().nonnegative();
const listed = z.object({ data: z.array(z.unknown()) });
/** What a token costs from a prompt's length on: `min` tokens. */
const tiers = z.array(z.object({ cost: amount, min: z.coerce.number() })).optional().catch(undefined);
const model = z.object({ id: z.string().max(200), type: z.literal("language"), pricing: z.object({ input: amount, output: amount, input_tiers: tiers, output_tiers: tiers }) });

/** Dollars a token, as listed, to dollars a million tokens. */
const million = (usd: number) => Number((usd * 1_000_000).toPrecision(6));

/** The language models of the list's answer that have a price. */
export function readPrices(answer: unknown, at: number): PriceList {
  const prices: Record<string, Price> = {};
  const long: Record<string, LongPrice> = {};
  for (const row of listed.parse(answer).data) {
    const one = model.safeParse(row);
    if (!one.success || /-(batch|fast)$/.test(one.data.id)) continue;
    const { input, output, input_tiers: reading, output_tiers: writing } = one.data.pricing;
    if (input === 0 && output === 0) continue;
    prices[one.data.id] = [million(input), million(output)];
    const top = reading?.at(-1);
    if (top !== undefined && top.min > 0 && top.cost > input) long[one.data.id] = [top.min - 1, million(top.cost), million(writing?.at(-1)?.cost ?? output)];
  }
  if (Object.keys(prices).length === 0) throw new Error("The price list came back empty.");
  return { on: dayOf(at), prices, long };
}

export async function fetchPrices(at: number): Promise<PriceList> {
  const answer = await fetch(LIST, { signal: AbortSignal.timeout(15_000) });
  if (!answer.ok) throw new Error(`The price list answered ${answer.status}.`);
  return readPrices(await answer.json(), at);
}
