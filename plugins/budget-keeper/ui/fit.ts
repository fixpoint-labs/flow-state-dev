/**
 * What models are good at, by published test scores, and which one fits a kind of work better than
 * another. Pure functions the screens and the server share. The scores are others' measurements:
 * nothing here makes one up, and a model without one is never ranked.
 */
import { costAt, plainId, type Prices, type Tokens, WORTH } from "./rules";

/** Who measured a score. Each has its own scale, so scores are only compared within one kind of work. */
export const SOURCES = {
  aa: {
    name: "Artificial Analysis",
    url: "https://artificialanalysis.ai/methodology/capability-indices",
    how: "An index out of 100, put together from several tests. It is the model's best result at any reasoning level, so yours may do less at a lower one.",
    /** Scores this near each other count as level. */
    level: 3,
  },
  da: {
    name: "Design Arena",
    url: "https://designarena.org",
    how: "A rating from people who saw two models' results side by side and picked the better one. A new model starts near 1,200, and more is better.",
    level: 30,
  },
} as const;
export type SourceId = keyof typeof SOURCES;

/** The kinds of work there is a score for: what the public list calls each, and whose it is. */
export const WORKS = [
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
  { id: "spreadsheets", label: "Spreadsheets", from: "da", field: "agents/spreadsheet" },
] as const satisfies readonly { id: string; label: string; from: SourceId; field: string }[];
export type Work = (typeof WORKS)[number];
export type WorkId = Work["id"];
export const workOf = (id: string): Work => WORKS.find((one) => one.id === id) ?? WORKS[0];

/** What the public list says about one model. */
export interface Facts {
  readonly id: string;
  readonly about: string;
  /** The UTC day it was added to the list, or `null`. */
  readonly added: string | null;
  /** How many tokens it takes at once. */
  readonly context: number | null;
  /** What it reads beside text: "image", "file". */
  readonly reads: readonly string[];
  readonly tools: boolean;
  readonly scores: Readonly<Partial<Record<WorkId, number>>>;
}
export interface Catalog {
  /** When it was read. */
  readonly at: number;
  readonly models: readonly Facts[];
}
/** A list older than this is read again when the screen opens. */
export const STALE = 24 * 60 * 60_000;

/** A model's id without its maker, whose name the lists spell differently: `zai` and `z-ai`. */
const bare = (model: string) => plainId(model).replace(/^.*\//, "");
export type FactsOf = (model: string) => Facts | undefined;
export function factsOf(catalog: Catalog | null): FactsOf {
  const byName = new Map((catalog?.models ?? []).map((one) => [bare(one.id), one]));
  return (model) => byName.get(bare(model));
}

/** The mix priced for a teammate that hasn't worked yet: most of what an agent uses is reading. */
export const USUAL: Tokens = { input: 900_000, output: 100_000 };

/** A model against the one in use, for one kind of work. */
export interface Fit {
  readonly model: string;
  readonly score: number;
  /** Points above the one in use. */
  readonly ahead: number;
  /** How much less the same tokens cost, 0 to 1. Never below 0. */
  readonly saves: number;
  readonly why: "stronger" | "cheaper" | "both";
}
export interface Weighing {
  readonly work: Work;
  readonly facts: FactsOf;
  readonly prices: Prices;
}
/**
 * What `to` has over `from` for this work, or `null` when it isn't plainly the better fit: it must
 * score higher at no more cost, or cost much less and score about as high. A model that is better in
 * one and worse in the other is a trade the user makes, so it is never called a better fit.
 */
export function fitOf({ work, facts, prices }: Weighing, from: string, to: string, tokens: Tokens): Fit | null {
  const [was, score] = [facts(from)?.scores[work.id], facts(to)?.scores[work.id]];
  const [now, then] = [prices(from)?.price, prices(to)?.price];
  if (was === undefined || score === undefined || now === undefined || then === undefined || bare(from) === bare(to)) return null;
  const costs = costAt(now, tokens);
  const saves = costs === 0 ? 0 : 1 - costAt(then, tokens) / costs;
  if (saves < 0 || (costs === 0 && costAt(then, tokens) > 0)) return null;
  const ahead = score - was;
  const { level } = SOURCES[work.from];
  const [stronger, cheaper] = [ahead > level, saves >= WORTH && ahead >= -level];
  return stronger || cheaper ? { model: to, score, ahead, saves, why: stronger && cheaper ? "both" : stronger ? "stronger" : "cheaper" } : null;
}

/** The better fits among `models`: the strongest one, and the cheapest when that is another. */
export function fitsFor(weighing: Weighing, from: string, models: readonly string[], tokens: Tokens): readonly Fit[] {
  const found = models.flatMap((to) => fitOf(weighing, from, to, tokens) ?? []);
  const strongest = [...found].sort((a, b) => b.ahead - a.ahead || b.saves - a.saves)[0];
  const cheapest = [...found].filter((one) => one.why !== "stronger").sort((a, b) => b.saves - a.saves || b.ahead - a.ahead)[0];
  return strongest === undefined ? [] : cheapest === undefined || cheapest.model === strongest.model ? [strongest] : [strongest, cheapest];
}

/** A fit in words: "Scores 5 points higher and costs 40% less." */
export function fitLine({ ahead, saves }: Fit, work: Work, percent: (share: number) => string): string {
  const points = Math.abs(Math.round(ahead));
  const { level } = SOURCES[work.from];
  const strength = Math.abs(ahead) <= level ? (points === 0 ? "Scores the same" : `Scores about the same (${points} ${points === 1 ? "point" : "points"} ${ahead > 0 ? "higher" : "lower"})`) : `Scores ${points} points higher`;
  return `${strength} and costs ${saves < 0.005 ? "the same" : `${percent(saves)} less`}.`;
}

export interface Outside extends Fit {
  /** The model of the team's that it is the better fit than. */
  readonly than: string;
}
/**
 * Priced models that aren't the team's and fit this work better than one it has, strongest first. One
 * that another model beats at no more cost is left out, whether that one is the team's or not.
 */
export function outsideFits(weighing: Weighing, mine: readonly string[], listed: readonly string[], tokens: Tokens, most: number): readonly Outside[] {
  const { work, facts, prices } = weighing;
  const has = new Set(mine.map(bare));
  const rate = (model: string) => {
    const [score, price] = [facts(model)?.scores[work.id], prices(model)?.price];
    return score === undefined || price === undefined ? [] : [{ model, score, cost: costAt(price, tokens) }];
  };
  const rated = [...mine, ...listed.filter((one) => !has.has(bare(one)))].flatMap(rate);
  // Those of the team's it could stand in for, the strongest first.
  const ours = rated.filter((one) => has.has(bare(one.model))).sort((a, b) => b.score - a.score);
  return rated
    .filter((one) => !has.has(bare(one.model)))
    .filter((one) => !rated.some((other) => other !== one && other.score >= one.score && other.cost <= one.cost && (other.score > one.score || other.cost < one.cost)))
    .flatMap((one): Outside[] => {
      for (const { model: than } of ours) {
        const fit = fitOf(weighing, than, one.model, tokens);
        if (fit !== null) return [{ ...fit, than }];
      }
      return [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, most);
}

/** The kinds of work a model does best next to `others`: where it leads them, by name. */
export function leads(facts: FactsOf, model: string, others: readonly string[]): readonly Work[] {
  const mine = facts(model)?.scores ?? {};
  return WORKS.filter((work) => {
    const score = mine[work.id];
    const rest = others.filter((one) => bare(one) !== bare(model)).flatMap((one) => facts(one)?.scores[work.id] ?? []);
    return score !== undefined && rest.length > 0 && rest.every((one) => score > one);
  });
}
