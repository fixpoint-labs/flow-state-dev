/** Today's list prices, from the AI Gateway's public list. The request carries nothing about the user, and only when they ask for it. */
import { z } from "zod";
import { dayOf, type Price, type PriceList } from "../ui/rules";

const LIST = "https://ai-gateway.vercel.sh/v1/models";
const amount = z.coerce.number().finite().nonnegative();
const listed = z.object({ data: z.array(z.unknown()) });
const model = z.object({ id: z.string().max(200), type: z.literal("language"), pricing: z.object({ input: amount, output: amount }) });

/** Dollars a token, as listed, to dollars a million tokens. */
const million = (usd: number) => Number((usd * 1_000_000).toPrecision(6));

/** The language models of the list's answer that have a price. */
export function readPrices(answer: unknown, at: number): PriceList {
  const prices: Record<string, Price> = {};
  for (const row of listed.parse(answer).data) {
    const one = model.safeParse(row);
    if (!one.success || /-(batch|fast)$/.test(one.data.id)) continue;
    const { input, output } = one.data.pricing;
    if (input > 0 || output > 0) prices[one.data.id] = [million(input), million(output)];
  }
  if (Object.keys(prices).length === 0) throw new Error("The price list came back empty.");
  return { on: dayOf(at), prices };
}

export async function fetchPrices(at: number): Promise<PriceList> {
  const answer = await fetch(LIST, { signal: AbortSignal.timeout(15_000) });
  if (!answer.ok) throw new Error(`The price list answered ${answer.status}.`);
  return readPrices(await answer.json(), at);
}
