/**
 * What Budget Keeper's numbers mean, as pure functions the screens and the server share: what a
 * teammate's recorded tokens cost, who costs the most, which cheaper model to try, and what a
 * blind try showed. No imports, so one copy decides everywhere.
 */

/** Tokens read and written. */
export interface Tokens {
  readonly input: number;
  readonly output: number;
}
/** What one model or coding tool used for a teammate, as Workstation records it. `costUsd` only where a coding tool reported a charge. */
export interface Source {
  readonly source: string;
  readonly kind: "model" | "harness";
  readonly billing: "api-key" | "subscription" | null;
  readonly costUsd: number | null;
  readonly runs: number;
  readonly unreported: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Who served a model's calls: its maker or a gateway. Only in a day's record, and `null` or missing when that wasn't kept. */
  readonly provider?: string | null;
}
/** One teammate's recorded usage over a period. */
export interface Usage {
  readonly worker: string;
  readonly gone: boolean;
  readonly bySource: readonly Source[];
}

/** US dollars for a million tokens: read, written. */
export type Price = readonly [read: number, written: number];
/** What a model costs once one prompt is longer than `over` tokens: over, read, written. */
export type LongPrice = readonly [over: number, read: number, written: number];
/** Prices by model id, and the day they were read. */
export interface PriceList {
  readonly on: string;
  readonly prices: Readonly<Record<string, Price>>;
  /** Only the models that are dearer for long prompts. */
  readonly long: Readonly<Record<string, LongPrice>>;
}
/** What one teammate used on one UTC day. */
export interface DayUsage {
  readonly day: string;
  readonly worker: string;
  readonly bySource: readonly Source[];
}

export type Choice = "first" | "second" | "same";
type Side = "from" | "to";
/** One job put to two models. `first` says whose answer is shown first. */
export interface Try {
  readonly id: string;
  readonly worker: string;
  readonly name: string;
  readonly job: string;
  readonly from: string;
  readonly to: string;
  readonly first: Side;
  readonly at: number;
  /** The run of the server that asked the models. */
  readonly run: string;
  readonly answers: Readonly<Record<Side, string>> | null;
  readonly used: Readonly<Record<Side, Tokens | null>>;
  /** The UTC day `used` was counted on, once it was. */
  readonly counted: string | null;
  readonly failed: string | null;
  readonly pick: Choice | null;
}
/** A try as the page gets it: until there is a pick, nothing that tells which model wrote which answer. */
export interface ShownTry extends Omit<Try, "first" | "run" | "answers" | "used" | "counted"> {
  readonly first: Side | null;
  readonly answers: readonly [string, string] | null;
  readonly used: Try["used"] | null;
}
/** A move of a teammate to another model, as a screen asks for it. */
export interface Move {
  readonly worker: string;
  readonly from: string;
  readonly to: string;
}
/** A teammate moved from here: the model it started on, and each one it was moved to since. The last may not have been made. */
export interface Switch {
  readonly worker: string;
  readonly from: string;
  readonly to: readonly string[];
}
/** Everything the plugin stores for one user. */
export interface Kept {
  readonly budget: number | null;
  /** The month ("2026-12") the user last saw that this budget was passed. */
  readonly told: string | null;
  /** Prices the user typed. */
  readonly own: Readonly<Record<string, Price>>;
  readonly tries: readonly Try[];
  /** What the tries themselves used. */
  readonly spent: readonly (Tokens & { readonly day: string; readonly model: string })[];
  readonly switches: readonly Switch[];
  readonly version: number;
}
export interface Shown extends Omit<Kept, "tries"> {
  readonly tries: readonly ShownTry[];
}

export const EMPTY: Kept = { budget: null, told: null, own: {}, tries: [], spent: [], switches: [], version: 0 };
export const MOST_TRIES = 20;
export const LONGEST = { job: 12_000, answer: 12_000, instructions: 40_000 } as const;
/** A try still unanswered after this long won't be. One that a restart cut off is known at once (`cutOff`). */
export const LOST_AFTER = 30 * 60_000;
const KEPT_DAYS = 90;

/** A change that isn't made, with the reason in the user's words. */
export class Refused extends Error {}

/** The UTC day `at` falls on, as Workstation counts days. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);
/** The UTC month `at` falls in: "2026-12". */
export const monthOf = (at: number): string => dayOf(at).slice(0, 7);
const DAY = 86_400_000;
/** What the costs can be shown for. All are whole UTC days, since Workstation records usage by them. */
export type Period = "today" | "yesterday" | "week" | "month";
/** The UTC days of `period`: when the first began, and when the last ended or ends. */
export function spanOf(period: Period, at: number): { readonly from: number; readonly to: number } {
  const today = Math.floor(at / DAY) * DAY;
  if (period === "yesterday") return { from: today - DAY, to: today };
  const back = { today: 0, week: 6, month: daysThisMonth(at) - 1 }[period];
  return { from: today - back * DAY, to: today + DAY };
}
/** Days so far in this UTC month, today included. */
export const daysThisMonth = (at: number): number => new Date(at).getUTCDate();

// ---- Prices

/** One spelling for the ways a model id is written: route, dots and dates aside. */
export const plainId = (model: string): string =>
  model
    .toLowerCase()
    .replace(/^[a-z-]+:(?=.*\/)/, "")
    .replace(/\./g, "-")
    .replace(/-20\d{6}$/, "");
export const sameModel = (a: string, b: string): boolean => plainId(a) === plainId(b);

/** A model's name as shown: `openai/gpt-6-luna` is "GPT 6 Luna". */
export function modelName(model: string): string {
  // A setting of the app's, not a model: which one it ran on isn't recorded.
  const job = /^(?:[\w-]+:)?intent\/(.+)$/.exec(model)?.[1];
  if (job !== undefined) return `Workstation's ${job} model`;
  const words = model.slice(model.lastIndexOf("/") + 1).replace(/-20\d{6}$/, "").split("-");
  const named = words[0]?.toLowerCase() === "claude" && words.length > 1 ? words.slice(1) : words;
  return named
    .map((word) => (/^(gpt|glm)$/i.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ")
    .replace(/(\d) (\d)/g, "$1.$2");
}

/** What each model costs: the user's own price first, then the list. */
export type Prices = (model: string) => { readonly price: Price; readonly own: boolean; readonly long?: LongPrice } | null;
export function pricesOf(own: Kept["own"], list: PriceList): Prices {
  const index = <T,>(prices: Readonly<Record<string, T>>) => new Map(Object.entries(prices).map(([id, price]) => [plainId(id), price]));
  const [mine, listed, long] = [index(own), index(list.prices), index(list.long)];
  return (model) => {
    const id = plainId(model);
    const typed = mine.get(id);
    if (typed !== undefined) return { price: typed, own: true };
    const price = listed.get(id);
    return price === undefined ? null : { price, own: false, long: long.get(id) };
  };
}

/** The dearest a compared model may be, in dollars a million tokens: read, written. */
const DEAREST: Price = [10, 50];
/**
 * Whether two models may be compared. A comparison names its models in the request and runs them on the
 * server's keys, so both must be on the server's own `list` at no more than `DEAREST`. A price a user
 * typed doesn't count: it would let them name any model.
 */
export const comparable = (list: PriceList, from: string, to: string): boolean => whyNot(list, from, to) === null;
/** Why two models can't be compared, in words, or `null` when they can. */
export function whyNot(list: PriceList, from: string, to: string): string | null {
  const listed = pricesOf({}, list);
  for (const model of [from, to]) {
    const price = listed(model)?.price;
    if (price === undefined) return `Can't be compared here: ${modelName(model)} isn't on the public price list.`;
    if (price[0] > DEAREST[0] || price[1] > DEAREST[1]) return `Can't be compared here: ${modelName(model)} is over the price limit for a comparison.`;
  }
  return null;
}
/** What moving from one model to another costs more on long prompts, where the saving shown doesn't hold. Usage doesn't say how long each prompt was. */
export function longNote(prices: Prices, from: string, to: string): string | null {
  const times = (model: string) => {
    const found = prices(model);
    return found?.long === undefined || found.price[0] === 0 ? 1 : found.long[1] / found.price[0];
  };
  const [now, then] = [times(from), times(to)];
  return then <= now ? null : `${modelName(to)} costs ${Number(then.toFixed(1))} times as much for a prompt over ${tokenCount(prices(to)!.long![0])} tokens.`;
}

/** What a person typed as dollars: "1,250.50", "$20" or "12,50". `null` when it could mean two amounts, or none. */
export function amountOf(typed: string): number | null {
  const text = typed.trim().replace(/^\$\s*/, "");
  if (/^(\d+\.?\d*|\.\d+)$/.test(text)) return Number(text);
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(text)) return Number(text.replace(/,/g, ""));
  return /^\d+,\d{1,2}$/.test(text) ? Number(text.replace(",", ".")) : null;
}

export const costAt = ([read, written]: Price, { input, output }: Tokens): number => (input * read + output * written) / 1_000_000;

// ---- Who costs what

export interface SourceCost extends Tokens {
  readonly id: string;
  readonly kind: "model" | "harness";
  readonly billing: Source["billing"];
  /** Who served it, where that was asked for and kept. */
  readonly provider: string | null;
  /** `null` when nothing says what it cost. */
  readonly usd: number | null;
  /** How often a coding tool ran, and how many of those runs didn't say what they used. */
  readonly runs: number;
  readonly unreported: number;
  /** A coding tool that never said how many tokens it used. */
  readonly silent: boolean;
}
export interface Cost extends Tokens {
  readonly worker: string;
  readonly gone: boolean;
  readonly usd: number | null;
  readonly sources: readonly SourceCost[];
  /** Part of what it used has no known cost, so `usd` is the least it cost. */
  readonly partial: boolean;
  /** Its part of the whole, 0 to 1: of the money when any is known, else of the tokens. `null` when it has no price and others do. */
  readonly share: number | null;
  /** `share` in words. Together they come to 100%. */
  readonly part: string;
}
export interface Spend {
  readonly costs: readonly Cost[];
  /** `null` when no source has a price. */
  readonly usd: number | null;
  readonly tokens: number;
  /** What has no price, by id: it is in no total. */
  readonly unpriced: readonly string[];
  /** Coding tools that ran on a subscription, by id: in no total either, and no price would help. */
  readonly inPlan: readonly string[];
}

const sumOf = (numbers: readonly (number | null)[]): number | null => {
  const known = numbers.filter((one) => one !== null);
  return known.length === 0 ? null : known.reduce((sum, one) => sum + one, 0);
};
/** What tokens a teammate or a whole team used. */
export const tokensOf = ({ input, output }: Tokens): number => input + output;

export function spendOf(usage: readonly Usage[], prices: Prices): Spend {
  const bare = usage.map((one) => {
    const sources = one.bySource.map((source): SourceCost => {
      const tokens = { input: source.inputTokens, output: source.outputTokens };
      const priced = source.kind === "model" ? prices(source.source) : null;
      return {
        ...tokens,
        id: source.source,
        kind: source.kind,
        billing: source.billing,
        provider: source.provider ?? null,
        usd: source.costUsd ?? (priced === null ? null : costAt(priced.price, tokens)),
        runs: source.runs,
        unreported: source.unreported,
        silent: source.runs > 0 && source.unreported === source.runs,
      };
    });
    return {
      worker: one.worker,
      gone: one.gone,
      input: sources.reduce((sum, source) => sum + source.input, 0),
      output: sources.reduce((sum, source) => sum + source.output, 0),
      usd: sumOf(sources.map((source) => source.usd)),
      partial: sources.some(isPartial),
      sources: [...sources].sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || tokensOf(b) - tokensOf(a)),
    };
  });
  const usd = sumOf(bare.map((one) => one.usd));
  const tokens = bare.reduce((sum, one) => sum + tokensOf(one), 0);
  const without = (plan: boolean) => [...new Set(bare.flatMap((one) => one.sources.filter((source) => source.usd === null && (source.billing === "subscription") === plan).map((source) => source.id)))];
  return {
    costs: withShares(bare, { usd, tokens }),
    usd,
    tokens,
    unpriced: without(false),
    inPlan: without(true),
  };
}

/** Who makes the models a coding tool runs, where it runs only theirs. */
const TOOL_OF: Readonly<Record<string, string>> = { "claude-code": "anthropic", codex: "openai" };
/** Whose model it is, whichever account the call went through. A model named only by its job, such as `intent/utility`, has a known maker only on your own key. */
export const providerOf = ({ id, kind, provider }: Pick<SourceCost, "id" | "kind" | "provider">): string | null => {
  if (kind === "harness") return TOOL_OF[id] ?? id;
  const [maker, name] = plainId(id).split("/");
  return name === undefined || maker === "intent" ? (gatewayOf({ kind, provider }) === "own" ? provider : null) : maker!;
};
/** The gateways Workstation can ask, in the order it asks them. */
const GATEWAYS = ["openrouter", "vercel"] as const;
/** What a call went through: a gateway, your own key with the model's maker, or a coding tool's own sign-in or key. `null` when Workstation didn't record it. */
export type Gateway = (typeof GATEWAYS)[number] | "own" | "tools" | null;
export const gatewayOf = ({ kind, provider }: Pick<SourceCost, "kind" | "provider">): Gateway =>
  kind === "harness" ? "tools" : provider === null ? null : (GATEWAYS.find((one) => one === provider) ?? "own");
export const gatewayName = (id: Gateway): string => (id === "own" ? "Your own keys" : id === "tools" ? "Coding tools" : providerName(id));
const PROVIDERS: Readonly<Record<string, string>> = {
  openai: "OpenAI", vercel: "Vercel AI Gateway", openrouter: "OpenRouter", deepseek: "DeepSeek", zai: "Z.ai", "z-ai": "Z.ai", minimax: "MiniMax", moonshotai: "Moonshot AI", xai: "xAI", "x-ai": "xAI", spacexai: "SpaceXAI", nvidia: "NVIDIA", stepfun: "StepFun",
};
export const providerName = (id: string | null): string =>
  id === null ? "Not recorded" : (PROVIDERS[id] ?? id.split(/[-_]/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" "));

export const toolName = (id: string) =>
  id
    .split(/[-_]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
export const sourceName = (source: Pick<SourceCost, "id" | "kind">) => (source.kind === "harness" ? toolName(source.id) : modelName(source.id));

/** A part of a spend: what one provider's models took, or what went through one gateway. */
export interface Part<K> extends Tokens {
  readonly of: K;
  readonly usd: number | null;
  /** Part of it has no known cost. */
  readonly partial: boolean;
  readonly share: number | null;
  readonly part: string;
  readonly sources: readonly SourceCost[];
}
/** A spend in parts, by what `of` says of each source, dearest first. */
function partsOf<K>(spend: Spend, of: (source: SourceCost) => K): readonly Part<K>[] {
  const groups = new Map<K, SourceCost[]>();
  for (const source of spend.costs.flatMap((cost) => cost.sources)) groups.set(of(source), [...(groups.get(of(source)) ?? []), source]);
  const bare = [...groups].map(([of, sources]) => ({
    of,
    sources,
    input: sources.reduce((sum, one) => sum + one.input, 0),
    output: sources.reduce((sum, one) => sum + one.output, 0),
    usd: sumOf(sources.map((one) => one.usd)),
    partial: sources.some(isPartial),
  }));
  return withShares(bare, spend);
}
/** By who makes the models. `spend` is counted with who served it. */
export const byProvider = (spend: Spend) => partsOf(spend, providerOf);
/** By what the calls went through, counted the same way. */
export const byGateway = (spend: Spend) => partsOf(spend, gatewayOf);
/** The gateways nothing went through. */
export const unusedGateways = (parts: readonly Part<Gateway>[]): readonly Gateway[] => GATEWAYS.filter((id) => !parts.some((one) => one.of === id));
/** What a part is made of, by the name `of` gives each source, dearest first. */
export function namedCosts(sources: readonly SourceCost[], of: (source: SourceCost) => string): readonly { readonly name: string; readonly usd: number | null }[] {
  return [...new Set(sources.map(of))].map((name) => ({ name, usd: sumOf(sources.filter((one) => of(one) === name).map((one) => one.usd)) })).sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
}

/** A source whose cost isn't all known, though it costs. */
const isPartial = (source: Pick<SourceCost, "billing" | "usd" | "unreported">): boolean => source.billing !== "subscription" && (source.usd === null || source.unreported > 0);

/** Each one's part of the whole `spend`, largest first. */
function withShares<T extends Tokens & { readonly usd: number | null }>(bare: readonly T[], { usd, tokens }: Pick<Spend, "usd" | "tokens">): (T & Pick<Cost, "share" | "part">)[] {
  const shareOf = (one: T): number | null => (usd !== null && usd > 0 ? (one.usd === null ? null : one.usd / usd) : tokens === 0 ? null : tokensOf(one) / tokens);
  const all = bare.map((one) => ({ ...one, share: shareOf(one) })).sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || tokensOf(b) - tokensOf(a));
  const parts = wholes(all.map((one) => one.share ?? 0));
  return all.map((one, at) => ({ ...one, part: one.share === null ? "" : said(parts[at]!, one.share) }));
}

/** Shares as whole percents that come to 100, the largest remainders rounded up. */
function wholes(shares: readonly number[]): readonly number[] {
  const down = shares.map((share) => Math.floor(share * 100));
  const left = Math.round(shares.reduce((sum, share) => sum + share * 100, 0)) - down.reduce((sum, one) => sum + one, 0);
  const up = new Set(shares.map((share, at) => ({ at, rest: share * 100 - down[at]! })).sort((a, b) => b.rest - a.rest).slice(0, left).map((one) => one.at));
  return down.map((one, at) => one + (up.has(at) ? 1 : 0));
}

/** The id the tries' own cost is listed under. */
export const TRIES = "budget-keeper/tries";
/** The id of what no teammate used: other plugins, and the app's own small jobs. */
export const ELSEWHERE = "budget-keeper/elsewhere";
const isUsed = (one: Source) => one.inputTokens + one.outputTokens > 0 || one.runs > 0;
/**
 * Workstation's records with the tries told apart. It counts them with everything else no teammate did
 * (`worker` ""), so what they really used (`spent`) comes out of that, and only what the user may know
 * of (`known`, see `shown`) goes back in, on a line of its own.
 */
export function withTries(records: readonly DayUsage[], spent: Kept["spent"], known: Kept["spent"]): readonly DayUsage[] {
  const out = records.filter((one) => one.worker !== "");
  for (const day of new Set([...records.filter((one) => one.worker === "").map((one) => one.day), ...known.map((one) => one.day)])) {
    let left = records.filter((one) => one.worker === "" && one.day === day).flatMap((one) => one.bySource);
    const by = (model: string) => (one: Source) => one.kind === "model" && sameModel(one.source, model);
    const tries = known
      .filter((one) => one.day === day)
      .map((one): Source => ({ source: one.model, kind: "model", billing: null, costUsd: null, runs: 0, unreported: 0, inputTokens: one.input, outputTokens: one.output, provider: left.find(by(one.model))?.provider ?? null }));
    for (const { model, input, output } of spent.filter((one) => one.day === day)) {
      let [read, written] = [input, output];
      left = left.map((one) => {
        if (!by(model)(one)) return one;
        const next = { ...one, inputTokens: Math.max(0, one.inputTokens - read), outputTokens: Math.max(0, one.outputTokens - written) };
        read -= one.inputTokens - next.inputTokens;
        written -= one.outputTokens - next.outputTokens;
        return next.inputTokens + next.outputTokens === 0 ? { ...next, runs: 0 } : next;
      });
    }
    left = left.filter(isUsed);
    if (left.length > 0) out.push({ day, worker: ELSEWHERE, bySource: left });
    if (tries.length > 0) out.push({ day, worker: TRIES, bySource: tries });
  }
  return out;
}
/** What each used over `period`, its days added up: by model and tool, and with `served` also by who served them. */
export const usageOver = (days: readonly DayUsage[], period: Period, at: number, here: (worker: string) => boolean, served = false): readonly Usage[] => usageIn(days, spanOf(period, at), here, served);
/** The same over any whole UTC days. */
export function usageIn(days: readonly DayUsage[], { from, to }: { readonly from: number; readonly to: number }, here: (worker: string) => boolean, served = false): readonly Usage[] {
  const all = new Map<string, Map<string, Source>>();
  for (const { day, worker, bySource } of days) {
    if (Date.parse(day) < from || Date.parse(day) >= to) continue;
    const mine = all.get(worker) ?? new Map<string, Source>();
    all.set(worker, mine);
    for (const { provider, ...one } of bySource) {
      const id = JSON.stringify([one.source, one.kind, one.billing, served ? provider : null]);
      const was = mine.get(id);
      mine.set(id, {
        ...one,
        ...(served ? { provider } : {}),
        costUsd: sumOf([was?.costUsd ?? null, one.costUsd]),
        runs: (was?.runs ?? 0) + one.runs,
        unreported: (was?.unreported ?? 0) + one.unreported,
        inputTokens: (was?.inputTokens ?? 0) + one.inputTokens,
        outputTokens: (was?.outputTokens ?? 0) + one.outputTokens,
      });
    }
  }
  return [...all].map(([worker, sources]) => ({ worker, gone: worker !== TRIES && worker !== ELSEWHERE && !here(worker), bySource: [...sources.values()] }));
}

/** "64%", never "0%" for something or "100%" for less than all. */
export const percent = (share: number): string => said(Math.round(share * 100), share);
function said(whole: number, share: number): string {
  if (whole === 0 && share > 0) return "under 1%";
  if (whole === 100 && share < 1) return "over 99%";
  return `${whole}%`;
}
/** Dollars in words: "$15", "$3.40", "0.4¢". */
export function money(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.0001) return "under 0.01¢";
  if (usd < 0.01) return `${Number((usd * 100).toPrecision(usd < 0.001 ? 1 : 2))}¢`;
  return usd >= 1_000 ? `$${Math.round(usd).toLocaleString("en-US")}` : `$${usd.toFixed(Number.isInteger(usd) ? 0 : 2)}`;
}
export interface JobPrice {
  readonly usd: string;
  readonly per: string;
}
/** What one job cost each of two models, to compare: by the thousand when one of them is too little to read. */
export function jobPrices(dear: number | null, cheap: number | null): readonly [JobPrice, JobPrice] {
  const small = [dear, cheap].some((cost) => cost !== null && cost < 0.01);
  const said = (cost: number | null): JobPrice => (cost === null ? { usd: "?", per: "cost not known" } : { usd: money(small ? cost * 1_000 : cost), per: small ? "for 1,000 answers like this" : "for this answer" });
  return [said(dear), said(cheap)];
}
export function tokenCount(tokens: number): string {
  const short = (n: number) => n.toFixed(1).replace(/\.0$/, "");
  if (tokens >= 999_950) return `${short(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${short(tokens / 1_000)}K`;
  return String(tokens);
}

/** Who costs the most, in one line. */
export function headline(spend: Spend, nameOf: (worker: string) => string): string {
  const [top, second, third] = spend.costs;
  if (top === undefined || top.share === null) return "Nothing spent yet";
  const what = spend.usd === null || spend.usd === 0 ? "tokens" : spend.unpriced.length + spend.inPlan.length > 0 ? "priced spend" : "spend";
  if (second === undefined || top.share === 1) return `${nameOf(top.worker)} is all of your ${what}`;
  if (second.share === top.share) {
    if (third !== undefined && third.share === top.share) return `Your teammates share your ${what} evenly`;
    return `${nameOf(top.worker)} and ${nameOf(second.worker)} are ${percent(top.share)} each of your ${what}`;
  }
  return `${nameOf(top.worker)} ${what === "tokens" ? "uses" : "costs"} ${top.part} of your ${what}`;
}

/** What the month comes to at the pace so far, or `null` in its first three days, which say too little. Months are UTC, as the usage is. */
export function monthEnd(usd: number, at: number): number | null {
  const now = new Date(at);
  const [first, next] = [0, 1].map((ahead) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + ahead, 1)) as [number, number];
  return at - first < 3 * 86_400_000 ? null : (usd * (next - first)) / (at - first);
}

/** Rows as a CSV file. Names and titles may come from a model, so none is left to run as a formula in a spreadsheet. */
export function csvOf(rows: readonly (readonly (string | number | null)[])[]): string {
  const cell = (value: string | number | null) => {
    if (value === null) return "";
    if (typeof value === "number") return String(value);
    const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("");
}

// ---- Tasks

export interface TaskSpend {
  readonly harness: string | null;
  readonly model: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costUsd?: number | null;
}
/** Who did a task, and when. */
export interface TaskWork {
  readonly assignee: string | null;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}
/** What a task cost: the likely figure, and the least and most it can be. These differ when its teammate ran on models at different prices. */
export interface TaskCost {
  readonly usd: number;
  readonly low: number;
  readonly high: number;
  readonly how: "about" | "between" | "reported";
}
/** A part of the tokens too small to matter to an estimate. */
const SMALL = 0.1;
/** Ends this near each other are one figure. */
const CLOSE = 1.25;
/**
 * What a task cost. A task records its tokens in one sum and only the model it called last, which is
 * often its teammate's memory and not the model that did the work. So its tokens are priced at the mix
 * of models its teammate used on the days it ran. When that mix has two prices, as on the day of a
 * switch, nothing says which of them this task had, so it gets both ends. A coding tool's own charge
 * is as reported.
 */
export function taskCost(spend: TaskSpend, work: TaskWork, days: readonly DayUsage[], prices: Prices): TaskCost | null {
  if (spend.harness !== null) return spend.costUsd == null ? null : { usd: spend.costUsd, low: spend.costUsd, high: spend.costUsd, how: "reported" };
  if (spend.model === null || spend.inputTokens === null) return null;
  const last = work.completedAt === null ? "9999" : dayOf(work.completedAt);
  const first = work.startedAt === null ? last : dayOf(work.startedAt);
  const mix = days.filter((one) => one.worker === work.assignee && one.day >= first && one.day <= last).flatMap((one) => one.bySource.filter((source) => source.kind === "model"));
  const rate = (at: 0 | 1, count: (source: Source) => number): { readonly mean: number; readonly low: number; readonly high: number } | null => {
    const all = mix.reduce((sum, source) => sum + count(source), 0);
    if (all === 0) {
      const price = prices(spend.model!)?.price[at];
      return price === undefined ? null : { mean: price, low: price, high: price };
    }
    const known = mix.flatMap((source) => {
      const price = prices(source.source)?.price[at];
      return price === undefined ? [] : [{ tokens: count(source), price }];
    });
    const tokens = known.reduce((sum, one) => sum + one.tokens, 0);
    if (tokens < all * (1 - SMALL)) return null;
    const mean = known.reduce((sum, one) => sum + one.tokens * one.price, 0) / tokens;
    const most = known.filter((one) => one.tokens >= all * SMALL).map((one) => one.price);
    return { mean, low: Math.min(mean, ...most), high: Math.max(mean, ...most) };
  };
  const [read, written] = [rate(0, (source) => source.inputTokens), rate(1, (source) => source.outputTokens)];
  if (read === null || written === null) return null;
  const at = (end: "mean" | "low" | "high") => costAt([read[end], written[end]], { input: spend.inputTokens!, output: spend.outputTokens ?? 0 });
  const [usd, low, high] = [at("mean"), at("low"), at("high")];
  return high > low * CLOSE ? { usd, low, high, how: "between" } : { usd, low: usd, high: usd, how: "about" };
}

/** Whether this month's costs passed the budget and the user hasn't seen it yet. */
export function overUnseen(now: Pick<Kept, "budget" | "told">, usd: number | null, at: number): boolean {
  return now.budget !== null && usd !== null && usd > now.budget && now.told !== monthOf(at);
}

// ---- A cheaper model

/** What the user's picks say about moving `worker` from one model to another. */
export interface Verdict {
  readonly judged: number;
  /** Tries where the user picked the cheaper answer, or couldn't tell. */
  readonly held: number;
}
export function verdictOf(tries: readonly ShownTry[], worker: string, from: string, to: string): Verdict {
  const judged = tries.filter((one) => one.worker === worker && one.pick !== null && sameModel(one.from, from) && sameModel(one.to, to));
  return { judged: judged.length, held: judged.filter((one) => pickedSide(one) !== "from").length };
}
/** Whose answer the user picked, or "same". Only for a try with a pick. */
export const pickedSide = ({ pick, first }: Judged): Side | "same" => (pick === "same" ? "same" : (pick === "first") === (first === "from") ? "from" : "to");
type Judged = { readonly pick: Choice | null; readonly first: Side | null };
/** Whether the user's picks argue against the move: worse more often than not. */
export const heldBack = ({ judged, held }: Verdict): boolean => judged > 0 && held * 2 < judged;
/** A judged try in words, from what each model's answer cost on that job. A cost that isn't known, or isn't lower, is never claimed. */
export function verdictLine(one: ShownTry, from: number | null, to: number | null): string {
  const picked = pickedSide(one);
  const less = from !== null && to !== null && to < from ? percent(1 - to / from) : null;
  if (picked === "same") return less === null ? "You saw no difference." : `You saw no difference, and ${modelName(one.to)} cost ${less} less.`;
  if (picked === "to" && less !== null) return `You preferred ${modelName(one.to)}, which cost ${less} less.`;
  if (picked === "from" && less !== null) return `You preferred ${modelName(one.from)}, which cost more.`;
  return `You preferred ${modelName(picked === "from" ? one.from : one.to)}.`;
}
/** A verdict in words. */
export const heldUp = ({ judged, held }: Verdict): string => (judged === 0 ? "Not compared yet" : `As good or better in ${held} of ${judged} blind ${judged === 1 ? "comparison" : "comparisons"}`);

export interface Cheaper {
  readonly model: string;
  /** How much less the same tokens cost on it, 0 to 1. */
  readonly saves: number;
  /** What that comes to on this teammate's work, in dollars, and as a part of all it cost. */
  readonly usd: number;
  readonly ofAll: number;
  readonly verdict: Verdict;
}
/** A cheaper model must save this much to be worth a try. */
export const WORTH = 0.3;
/**
 * The models of `available` that would do this teammate's recorded work on `model` for less,
 * cheapest first, with those the user's picks spoke against last. Only `model`'s own tokens count:
 * a coding tool's work, or another model's, doesn't move.
 */
export function cheaperFor(cost: Pick<Cost, "worker" | "sources" | "usd">, model: string, available: readonly string[], prices: Prices, tries: readonly ShownTry[]): readonly Cheaper[] {
  const now = prices(model)?.price;
  const work = cost.sources.find((source) => source.kind === "model" && sameModel(source.id, model));
  if (now === undefined || work === undefined) return [];
  const costs = costAt(now, work);
  if (costs === 0) return [];
  return available
    .flatMap((other): Cheaper[] => {
      const price = prices(other)?.price;
      if (price === undefined || sameModel(other, model)) return [];
      const usd = costs - costAt(price, work);
      const saves = usd / costs;
      return saves < WORTH ? [] : [{ model: other, saves, usd, ofAll: usd / (cost.usd ?? costs), verdict: verdictOf(tries, cost.worker, model, other) }];
    })
    .sort((a, b) => Number(heldBack(a.verdict)) - Number(heldBack(b.verdict)) || b.saves - a.saves);
}

export type TryState = "running" | "failed" | "ready" | "judged";
export function stateOf(one: Pick<Try, "failed" | "pick" | "at"> & { readonly answers: unknown }, at: number): TryState {
  if (one.failed !== null) return "failed";
  if (one.answers !== null) return one.pick === null ? "ready" : "judged";
  return at - one.at > LOST_AFTER ? "failed" : "running";
}

// ---- What may change

export type Edit =
  | { readonly do: "budget"; readonly usd: number | null }
  | { readonly do: "told"; readonly month: string }
  | { readonly do: "price"; readonly model: string; readonly price: Price | null }
  | { readonly do: "pick"; readonly id: string; readonly pick: Choice }
  | { readonly do: "drop"; readonly id: string }
  | { readonly do: "switched"; readonly change: Move }
  | { readonly do: "unswitched"; readonly undone: Switch };

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");

const sameSwitch = (a: Switch, b: Switch) => a.worker === b.worker && a.from === b.from && a.to.join(" ") === b.to.join(" ");
/** Whether `one` is in force: its teammate runs on a model it was moved to. */
export const inForce = (one: Switch, model: string): boolean => !sameModel(model, one.from) && one.to.some((to) => sameModel(to, model));

export function apply(now: Kept, edit: Edit): Kept {
  const next = change(now, edit);
  return { ...next, version: now.version + 1 };
}
function change(now: Kept, edit: Edit): Kept {
  switch (edit.do) {
    case "budget":
      if (edit.usd !== null && !(edit.usd > 0 && edit.usd <= 1_000_000)) throw new Refused("A budget is an amount above $0, up to $1,000,000.");
      return { ...now, budget: edit.usd, told: null };
    case "told":
      return { ...now, told: edit.month };
    case "price": {
      const id = plainId(edit.model);
      const { [id]: _was, ...others } = now.own;
      if (edit.price === null) return { ...now, own: others };
      if (edit.price.some((one) => !(one >= 0 && one <= 10_000))) throw new Refused("A price is $0 or more for a million tokens.");
      return { ...now, own: { ...others, [id]: edit.price } };
    }
    case "pick": {
      const found = now.tries.find((one) => one.id === edit.id);
      if (found === undefined) throw new Refused("That comparison is gone. Start another.");
      if (found.answers === null) throw new Refused("Both answers aren't in yet.");
      // The first pick was the blind one. Another window's later one doesn't count.
      if (found.pick !== null) return now;
      return { ...now, tries: now.tries.map((one) => (one === found ? { ...one, pick: edit.pick } : one)) };
    }
    case "drop":
      return { ...now, tries: now.tries.filter((one) => one.id !== edit.id) };
    case "switched": {
      const { worker, from, to } = edit.change;
      const was = now.switches.find((one) => one.worker === worker);
      // Moved again: "back" is still where it started, and works from the last model too, should this move fail.
      const next: Switch = was !== undefined && was.to.some((one) => sameModel(one, from)) ? { ...was, to: [...was.to.filter((one) => !sameModel(one, to)), to].slice(-20) } : { worker, from, to: [to] };
      return { ...now, switches: [...now.switches.filter((one) => one !== was), next].slice(-100) };
    }
    case "unswitched":
      // Only the one that was undone: another window may have made a new one since.
      return { ...now, switches: now.switches.filter((one) => !sameSwitch(one, edit.undone)) };
  }
}

/** Put a new try on the record, unless another is still running. */
export function begin(now: Kept, asked: Pick<Try, "id" | "worker" | "name" | "job" | "from" | "to" | "first" | "at" | "run">): Kept {
  const job = asked.job.trim();
  if (job === "") throw new Refused("Say what the job is first.");
  if (job.length > LONGEST.job) throw new Refused(`That job is too long. Keep it under ${LONGEST.job.toLocaleString("en-US")} characters.`);
  if (sameModel(asked.from, asked.to)) throw new Refused("Pick two different models.");
  if (now.tries.some((one) => stateOf(one, asked.at) === "running")) throw new Refused("Another comparison is still running. Wait for it to finish.");
  const started: Try = { ...asked, name: oneLine(asked.name), job, answers: null, used: { from: null, to: null }, counted: null, failed: null, pick: null };
  // The oldest goes first, but never one whose answers still wait for a pick.
  const oldest = now.tries.length < MOST_TRIES ? undefined : now.tries.find((one) => stateOf(one, asked.at) !== "ready");
  if (oldest === undefined && now.tries.length >= MOST_TRIES) throw new Refused(`${MOST_TRIES} comparisons still wait for your pick. Judge one first.`);
  return { ...now, tries: [...now.tries.filter((one) => one !== oldest), started], version: now.version + 1 };
}

/** The record as the server's run `run` finds it: a comparison another run was asking the models for was cut off when that one stopped. */
export function cutOff(now: Kept, run: string): Kept {
  const lost = (one: Try) => one.run !== run && one.answers === null && one.failed === null;
  return now.tries.some(lost) ? { ...now, tries: now.tries.map((one) => (lost(one) ? { ...one, failed: "Workstation stopped before both models had answered. Anything they cost until then isn't in your total." } : one)) } : now;
}

/** What came of a try: both answers, or why not. What it used counts either way, and also when it was stopped meanwhile. */
export function finish(now: Kept, asked: Pick<Try, "id" | "from" | "to">, came: { readonly answers: Record<Side, string | null>; readonly used: Try["used"]; readonly why: string | null }, at: number): Kept {
  const found = now.tries.find((one) => one.id === asked.id);
  const spent = [...now.spent.filter((one) => one.day >= dayOf(at - KEPT_DAYS * 86_400_000))];
  for (const side of ["from", "to"] as const) {
    const used = came.used[side];
    if (used === null) continue;
    const day = dayOf(at);
    const model = asked[side];
    const was = spent.findIndex((one) => one.day === day && one.model === model);
    if (was < 0) spent.push({ day, model, ...used });
    else spent[was] = { day, model, input: spent[was]!.input + used.input, output: spent[was]!.output + used.output };
  }
  const silent = (["from", "to"] as const).filter((side) => (came.answers[side] ?? "").trim() === "");
  const failed = silent.length === 0 ? null : `${silent.map((side) => modelName(asked[side])).join(" and ")} didn't answer.${came.why === null ? "" : ` ${oneLine(came.why).slice(0, 200)}`}`;
  const cut = (text: string) => (text.length <= LONGEST.answer ? text : `${text.slice(0, LONGEST.answer)}\n\n(The rest was too long to keep.)`);
  return {
    ...now,
    spent,
    version: now.version + 1,
    tries: now.tries.map((one) => (one !== found ? one : { ...one, used: came.used, counted: dayOf(at), failed, answers: failed === null ? { from: cut(came.answers.from!), to: cut(came.answers.to!) } : null })),
  };
}

/**
 * The record as the page may see it: which model wrote which answer only once there is a pick.
 * What such a try used stays out of the total until then too, since the longer answer used more.
 */
export function shown(now: Kept): Shown {
  const blind = now.tries.filter((one) => one.answers !== null && one.pick === null);
  const hidden = (day: string, model: string, part: keyof Tokens) =>
    blind.filter((one) => one.counted === day).reduce((sum, one) => sum + (one.from === model ? (one.used.from?.[part] ?? 0) : 0) + (one.to === model ? (one.used.to?.[part] ?? 0) : 0), 0);
  return {
    ...now,
    spent: now.spent
      .map((one) => ({ ...one, input: one.input - hidden(one.day, one.model, "input"), output: one.output - hidden(one.day, one.model, "output") }))
      .filter((one) => tokensOf(one) > 0),
    tries: now.tries.map(({ counted: _day, run: _run, ...one }) => ({
      ...one,
      first: one.pick === null ? null : one.first,
      used: one.pick === null ? null : one.used,
      answers: one.answers === null ? null : one.first === "from" ? [one.answers.from, one.answers.to] : [one.answers.to, one.answers.from],
    })),
  };
}
