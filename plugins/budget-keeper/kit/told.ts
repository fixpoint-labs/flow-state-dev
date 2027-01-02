/** What another teammate is told about the costs, written by code: which days a question means, and what was spent in them. */
import { byGateway, byProvider, type DayUsage, dayOf, daysThisMonth, ELSEWHERE, gatewayName, headline, type Kept, type Part, type Prices, modelName, money, monthEnd, providerName, type SourceCost, sourceName, type Spend, spendOf, tokenCount, tokensOf, toolName, TRIES, usageIn } from "../ui/rules";

const DAY = 86_400_000;
/** As far as one answer reaches. */
const MOST_DAYS = 92;
/** A message between teammates holds 8,000 characters. */
const MOST = { list: 5_500, name: 80 } as const;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

/** UTC days, `to` being when the last one ends. */
export interface Span {
  readonly name: string;
  readonly from: number;
  readonly to: number;
}

/** The days a question is about, and this month when it says none. */
export function spanMeant(question: string, now: number): Span {
  const text = question.toLowerCase();
  const today = Date.parse(dayOf(now));
  const [year, month] = [new Date(now).getUTCFullYear(), new Date(now).getUTCMonth()];
  const monthOf = (name: string, of: number, at: number): Span => ({ name, from: Date.UTC(of, at, 1), to: Date.UTC(of, at + 1, 1) });

  const dates = [...text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(([day]) => Date.parse(day)).filter((at) => !Number.isNaN(at));
  if (dates.length > 0) {
    const [first, last] = [Math.min(...dates), Math.max(...dates)];
    return { name: first === last ? "That day" : "Those days", from: Math.max(first, last - (MOST_DAYS - 1) * DAY), to: last + DAY };
  }
  // "may" and "march" are also words, so a month counts only where a date would stand.
  const named = new RegExp(`\\b(?:in|for|during|of) ${MONTH}\\b(?! \\d{1,2}\\b)(?:,? (\\d{4})\\b)?|\\b${MONTH},? (\\d{4})\\b`).exec(text);
  if (named !== null) {
    const at = MONTHS.findIndex((one) => one.startsWith((named[1] ?? named[3])!.slice(0, 3)));
    const said = named[2] ?? named[4];
    // Without a year, the last time that month came round.
    return monthOf("That month", said === undefined ? (at > month ? year - 1 : year) : Number(said), at);
  }
  if (/\byesterday\b/.test(text)) return { name: "Yesterday", from: today - DAY, to: today };
  if (/\btoday\b|\b24 hours\b/.test(text)) return { name: "Today so far", from: today, to: today + DAY };
  if (/\bweek\b|\b(?:7|seven) days\b/.test(text)) return { name: "The last 7 days", from: today - 6 * DAY, to: today + DAY };
  if (/\b(?:last|previous) month\b/.test(text)) return monthOf("Last month", year, month - 1);
  return { name: "This month so far", from: today - (daysThisMonth(now) - 1) * DAY, to: today + DAY };
}

const dateOf = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** A name from the user's team, on one line. */
const flat = (name: string) => name.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MOST.name);

const ONLY_READS = "Costs are Workstation's recorded tokens at list prices, so the bill can differ. This only reads the record. The user sets a budget, types a price, compares models and switches a teammate on the Budget Keeper page, which also has what each task cost.";

/** What was spent over `span`, and by whom. `nameOf` is `undefined` for a teammate who is no longer on the team. */
export function spendInWords({ days, span, now, prices, pricesOn, budget, nameOf }: { readonly days: readonly DayUsage[]; readonly span: Span; readonly now: number; readonly prices: Prices; readonly pricesOn: string; readonly budget: Kept["budget"]; readonly nameOf: (worker: string) => string | undefined }): string {
  const here = (worker: string) => nameOf(worker) !== undefined;
  const spend = spendOf(usageIn(days, span, here), prices);
  const served = spendOf(usageIn(days, span, here, true), prices);
  const current = span.from === Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1) && span.to > now;
  const last = Math.min(span.to, Math.max(now, span.from + 1)) - 1;
  const dates = dayOf(span.from) === dayOf(last) ? dateOf(span.from) : `${dateOf(span.from)} to ${dateOf(last)}`;
  const title = `${span.name} (${dates}, in UTC days)`;
  if (spend.costs.length === 0) return `${title}: Workstation has no usage on record. ${ONLY_READS}`;

  const called = (worker: string) => (worker === TRIES ? "Comparing models" : worker === ELSEWHERE ? "Everything else (other plugins and the app's own small jobs)" : flat(nameOf(worker) ?? worker));
  const lines = spend.costs.map((cost) => `- ${called(cost.worker)}${cost.gone ? " (no longer on the team)" : ""}: ${amount(cost)}. ${cost.sources.map((source) => `${flat(sourceName(source))} ${priced(source)}`).join(", ")}.`);
  let size = 0;
  const fit = lines.filter((line) => (size += line.length + 1) <= MOST.list);
  const partial = spend.costs.some((cost) => cost.partial);
  return [
    `${title}: ${spend.usd === null ? `${tokenCount(spend.tokens)} tokens, with no known price` : `${partial ? "at least" : "about"} ${money(spend.usd)} on models, ${tokenCount(spend.tokens)} tokens`}. ${headline(spend, called)}.${current ? budgetLine(spend, budget, now) : ""}`,
    [...fit, ...(fit.length === lines.length ? [] : [`${lines.length - fit.length} more didn't fit. They are on the Budget Keeper page.`])].join("\n"),
    `${partsLine("By who makes the model", byProvider(served), providerName)}\n${partsLine("By what the calls went through", byGateway(served), gatewayName)}`,
    `${uncounted(spend)}List prices are from ${pricesOn}. ${ONLY_READS}`,
  ].join("\n\n");
}

type Counted = Pick<Part<unknown>, "usd" | "partial" | "part" | "input" | "output">;
const amount = (one: Counted) => `${one.usd === null ? "" : `${money(one.usd)}${one.partial ? " or more" : ""}, `}${one.part === "" ? "" : `${one.part}, `}${tokenCount(tokensOf(one))} tokens${one.usd === null ? " with no known price" : ""}`;
const priced = (source: SourceCost) => (source.usd === null ? (source.billing === "subscription" ? "on the user's subscription" : `${tokenCount(tokensOf(source))} tokens, no known price`) : money(source.usd));
const partsLine = <K,>(what: string, parts: readonly Part<K>[], nameOf: (of: K) => string) => `${what}: ${parts.map((one) => `${nameOf(one.of)} ${one.usd === null ? `${tokenCount(tokensOf(one))} tokens` : money(one.usd)}`).join(", ")}.`;

function budgetLine({ usd }: Spend, budget: number | null, now: number): string {
  if (budget === null) return " The user has set no monthly budget.";
  const spent = usd ?? 0;
  const stands = spent > budget ? `is passed by ${money(spent - budget)}` : `has ${money(budget - spent)} left`;
  const end = monthEnd(spent, now);
  return ` The monthly budget of ${money(budget)} ${stands}. It only warns, and stops nobody.${end === null ? "" : ` At this pace the month comes to about ${money(end < 10 ? end : Math.round(end))}.`}`;
}

/** What is in no total. */
function uncounted({ unpriced, inPlan }: Spend): string {
  const said = (ids: readonly string[]) => ids.map((id) => flat(id.includes("/") ? modelName(id) : toolName(id))).join(", ");
  return `${unpriced.length === 0 ? "" : `Not in the total, since no price is known: ${said(unpriced)}. `}${inPlan.length === 0 ? "" : `Not in the total, since it runs on a subscription: ${said(inPlan)}. `}`;
}
