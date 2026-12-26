/** The sample: one incident as a list of acts, played over the room's own rules. Only the page has it. */
import { type Act, apply, NO_ROOMS, type Room } from "./rules";

type Step = { readonly by: string; readonly minute: number; /** How long after the step before it, in ms. */ readonly wait: number; readonly act: Act };
const take = (theory: string, by: string, text: string, wait: number): Step => ({ by, minute: 1, wait, act: { do: "take", key: `take-${theory}`, theory, text } });
const find = (theory: string, by: string, minute: number, wait: number, text: string, source: string): Step => ({ by, minute, wait, act: { do: "find", key: `find-${theory}`, theory, text, source } });
const settle = (theory: string, by: string, minute: number, wait: number, verdict: "unlikely" | "holds", why: string): Step => ({ by, minute, wait, act: { do: "settle", key: `settle-${theory}`, theory, verdict, why } });

export const STEPS: readonly Step[] = [
  { by: "You", minute: 0, wait: 0, act: { do: "open", key: "open", broken: "Checkout is down", desk: "" } },
  take("database", "Digger", "The database ran out of connections", 500),
  take("cards", "Lookout", "The card processor is having an outage", 350),
  take("coupon", "Tracer", "Today’s release broke coupon codes", 350),
  find("cards", "Lookout", 2, 1300, "Their status page shows no problems today", "status page"),
  settle("cards", "Lookout", 2, 900, "unlikely", "Cards are going through on every other page."),
  find("coupon", "Tracer", 3, 1100, "The release renamed a field that checkout still reads", "src/checkout/coupon.ts"),
  find("database", "Digger", 3, 900, "Connections peaked at 41 of 200", "logs/database.log"),
  settle("database", "Digger", 4, 900, "unlikely", "It never came close to its limit."),
  settle("coupon", "Tracer", 5, 1200, "holds", "Every failed order has a coupon. No other order failed."),
  { by: "You", minute: 6, wait: 1600, act: { do: "cause", key: "cause", theory: "coupon" } },
];

/** The sample after its first `count` steps, as if it began at `start`. */
export function sampleAt(count: number, start: number): Room {
  return STEPS.slice(0, Math.max(1, count)).reduce((all, step) => apply(all, "sample", step.act, { by: step.by, at: start + step.minute * 60_000 }), NO_ROOMS).rooms[0]!;
}
