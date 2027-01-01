/**
 * What the gallery says about a model: its rank, whether you have it, and why it is worth trying.
 * Pure functions the screens and the server share. Scores are others' measurements: nothing here
 * makes one up, and a model without one is never ranked by it.
 */

/** Who measured a score. Each has its own scale, so scores are only compared within one type of work. */
export const SOURCES = {
  aa: {
    name: "Artificial Analysis",
    url: "https://artificialanalysis.ai/methodology/capability-indices",
    how: "An index out of 100, put together from several tests. It is the model's best result at any reasoning level, so yours may do less at a lower one.",
  },
  da: {
    name: "Design Arena",
    url: "https://designarena.org",
    how: "A rating from people who saw two models' results side by side and picked the better one. A new model starts near 1,200, and more is better.",
  },
} as const;
export type SourceId = keyof typeof SOURCES;

/** The types of work there is a score for: what the public list calls each, and whose it is. */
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
export const workOf = (id: string): Work => WORKS.find((one) => one.id === id) ?? WORKS[0];

export interface Model {
  /** OpenRouter's id, `maker/model`. */
  readonly id: string;
  readonly name: string;
  readonly maker: string;
  readonly about: string;
  /** When OpenRouter added it, or `null`. */
  readonly added: number | null;
  /** The day it goes away, once that is announced. */
  readonly leaves: string | null;
  /** How many tokens it takes at once. */
  readonly context: number | null;
  /** What it reads beside text: "image", "file". */
  readonly reads: readonly string[];
  /** Dollars for a million tokens, read and written. */
  readonly price: readonly [number, number];
  /** Its place by tokens used on OpenRouter last week, 1 the most. */
  readonly used: number;
  readonly open: boolean;
  readonly scores: Readonly<Record<string, number>>;
  /** What Vercel's gateway calls it, or `null` when it doesn't list it. */
  readonly vercel: string | null;
  /** What is known of a model that costs nothing, or `null` for one with a price. */
  readonly free: Free | null;
}
/** How a free model is doing, as of the list it came with. */
export interface Free {
  /** The percent of the half hour before that it was up, or `null` when OpenRouter didn't say. Refusals for being busy aren't counted. */
  readonly up: number | null;
  /** OpenRouter lists every provider of it as keeping nothing it is sent. `false` also when its list didn't load. */
  readonly keepsNothing: boolean;
}
export interface Catalog {
  readonly at: number;
  readonly vercelRead: boolean;
  readonly models: readonly Model[];
}
/** An account a call can go to, by the name Settings has for it. */
export type Account = "direct" | "openrouter" | "vercel";
/** The account that would serve a model here and what to ask it for. `via` alone: that account doesn't list it, or its list is `unread`. */
export interface Served {
  readonly via: string | null;
  readonly id: string | null;
  readonly unread?: true;
  /** The account to ask first for it, or one that can't run it would be asked. */
  readonly first?: Account;
}
/** Whether its maker's own key can run a model. OpenAI's API doesn't serve the open models OpenAI publishes, and only OpenRouter serves a free one. */
export const ownKeyServes = ({ id, open, free }: Model) => free === null && !(open && id.startsWith("openai/"));

const DAY = 86_400_000;
/** A list older than this is read again when the page opens. */
export const STALE = DAY;
/** Which free models are up changes by the hour, so the Free tab reads a list older than this again. */
export const FREE_STALE = DAY / 96;
/** A free model up for less than this percent isn't one to start on now. */
export const WORKING = 90;
const NEW = 14 * DAY;
/** A new model is worth a look by itself while it is in this many by score. */
const NEAR_TOP = 20;
export const isNew = (model: Model, now: number) => model.added !== null && now - model.added < NEW;

/** A model's id without its maker or account, whose names the lists spell differently: `zai/glm-5.3` and `openrouter:z-ai/glm-5-3`. A free version is a model of its own. */
export const bare = (id: string) => id.replace(/^[^:/]+:/, "").replace(/:(?!free$).*$/, "").replace(/^.*\//, "").toLowerCase().replace(/\./g, "-");
/** The other way to have a model: the free version of one with a price, or the one with a price of a free version. */
export const otherWay = <M extends Model>(model: Model, models: readonly M[]) => models.find((one) => one.id === (model.free === null ? `${model.id}:free` : model.id.replace(/:free$/, "")));
export const sameModel = (a: string, b: string) => bare(a) === bare(b);

/** Workstation's saved settings, as far as the gallery reads them: the folder's stand in for the user's own, one setting at a time. */
export interface Saved {
  readonly user: Readonly<Record<string, unknown>> | null;
  readonly folder: Readonly<Record<string, unknown>> | null;
}
const ids = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);
/** What the settings say of the list: the models put on it beside the ones it starts from, and the ones taken off, which wins. */
export const savedLists = (saved: Saved | null | undefined) => {
  const read = (name: string) => ids(saved?.folder?.[name] ?? saved?.user?.[name]);
  return { added: read("modelsAdded"), off: read("modelsOff") };
};
/**
 * The folder's settings with `id` put on the list or taken off it. It goes in one list and leaves the
 * other, so this holds whichever models the list starts from. A save replaces all the settings, so
 * every other one is kept as it is. `first` is the account to ask for it before the others.
 */
export function withModel(saved: Saved | null, id: string, on: boolean, first?: Account): Record<string, unknown> {
  const { added, off } = savedLists(saved);
  // Settings takes a model by its maker and name, and chooses the account itself.
  const name = id.replace(/^[^:/]+:/, "");
  const without = (list: readonly string[]) => list.filter((one) => !sameModel(one, id));
  const routes = first === undefined ? {} : { routeFirst: { ...(saved?.folder?.routeFirst ?? {}), [name]: first } };
  return { ...saved?.folder, ...routes, modelsAdded: on ? [...without(added), name] : without(added), modelsOff: on ? without(off) : [...without(off), name] };
}

/**
 * Whether saving `next` as the folder's settings has to wait for a restart: it adds a model whose own account to ask
 * first is taken up only then, and until then another account would be asked. `running` are the models in use now.
 */
export function waits(saved: Saved | null, next: Readonly<Record<string, unknown>>, running: readonly string[]): boolean {
  const first = Object.keys({ ...(saved?.user?.routeFirst ?? {}), ...(next.routeFirst ?? {}) });
  const has = (list: readonly string[], id: string) => list.some((one) => sameModel(one, id));
  return ids(next.modelsAdded).some((id) => has(first, id) && !has(running, id));
}

/** The line a model belongs to, without its version: `anthropic/claude-opus` for every Claude Opus. */
export function lineOf(id: string): string {
  const words = id.replace(/^.*\//, "").toLowerCase().split(/[-_]/);
  // "70b" is a size and stays; "4.1", "v4" and "1214" are versions and go.
  const kept = words.map((word) => (/^\d+(\.\d+)?b$/.test(word) ? word : word.replace(/\d[\d.]*/g, ""))).filter((word) => word.length > 1);
  return `${id.slice(0, id.lastIndexOf("/"))}/${kept.join("-")}`;
}

/** What a million tokens cost when nine in ten are read, which is about how a teammate uses them. */
export const cost = ({ price: [read, written] }: Model) => read * 0.9 + written * 0.1;
const overall = (model: Model) => model.scores.overall;

/** A model Workstation is set up with, and who runs on it. */
export interface Mine {
  readonly id: string;
  /** Names of the teammates on it. */
  readonly users: readonly string[];
  /** It is the one a teammate without its own runs on. */
  readonly team: boolean;
}
export interface Pick<M extends Model = Model> {
  readonly model: M;
  /** Why it is worth trying, the strongest reason first. */
  readonly why: readonly string[];
}

const people = (names: readonly string[]) => (names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.length} teammates`);

/**
 * The models you don't have that are worth a look, each with why. Every reason is a fact from the
 * list: a newer version of one you have, the highest score (and the highest you have a key for), a higher score than your team's model for
 * no more money, the most used, or new and near the top. One that is about to go away is never picked.
 */
export function picks<M extends Model>(models: readonly M[], mine: readonly Mine[], now: number, reach: (model: M) => boolean, most = 4): readonly Pick<M>[] {
  const factsOf = (id: string) => models.find((one) => sameModel(one.id, id));
  const out = models.filter((one) => one.leaves === null && !mine.some(({ id }) => sameModel(id, one.id)));
  const found = new Map<M, string[]>();
  const add = (model: M | undefined, why: string) => {
    if (model !== undefined) found.set(model, [...(found.get(model) ?? []), why]);
  };
  const byScore = out.filter((one) => overall(one) !== undefined).sort((a, b) => overall(b)! - overall(a)! || cost(a) - cost(b));
  const had = mine.flatMap(({ id }) => overall(factsOf(id) ?? ({ scores: {} } as unknown as M)) ?? []);

  const upgrades = [...mine].sort((a, b) => Number(b.team) - Number(a.team) || b.users.length - a.users.length).flatMap((one) => {
    const old = factsOf(one.id);
    if (old === undefined || old.added === null) return [];
    const next = out
      .filter((other) => lineOf(other.id) === lineOf(old.id) && (other.added ?? 0) > old.added!)
      // A later version that does worse is no upgrade.
      .filter((other) => overall(other) === undefined || overall(old) === undefined || overall(other)! >= overall(old)!)
      .sort((a, b) => b.added! - a.added!)[0];
    return next === undefined ? [] : [{ next, why: `Newer version of ${old.name}${one.team ? ", your team's model" : one.users.length === 0 ? "" : `, which ${people(one.users)} ${one.users.length === 1 ? "uses" : "use"}`}` }];
  });
  upgrades.slice(0, 2).forEach(({ next, why }) => add(next, why));

  // It must beat every one you have. Only one about to go away can still score higher, and then the reason says so.
  const leads = (model: M | undefined, among: readonly M[], why: string) => {
    if (model === undefined || !had.every((score) => overall(model)! > score)) return;
    add(model, among.some((one) => (overall(one) ?? 0) > overall(model)!) ? `${why}, not counting any about to go away` : why);
  };
  const best = byScore[0];
  leads(best, models, "Highest overall score of any model here");
  if (best !== undefined && !reach(best)) leads(byScore.find(reach), models.filter(reach), "Highest overall score among the models your keys reach");

  const teams = mine.find((one) => one.team);
  const teamsOwn = teams === undefined ? undefined : factsOf(teams.id);
  if (teamsOwn !== undefined && overall(teamsOwn) !== undefined) {
    // Less than a point apart is level, not better.
    const better = byScore.find((one) => cost(one) <= cost(teamsOwn) && overall(one)! >= overall(teamsOwn)! + 1);
    if (better !== undefined) {
      const ahead = Math.round(overall(better)! - overall(teamsOwn)!);
      add(better, `Scores ${ahead} ${ahead === 1 ? "point" : "points"} higher than ${teamsOwn.name}, your team's model, for no more money`);
    }
  }

  const popular = [...out].sort((a, b) => a.used - b.used)[0];
  add(popular, popular?.used === 1 ? "Most used of these models on OpenRouter last week" : `Number ${popular?.used} by use on OpenRouter last week`);

  // What came out lately and already ranks near the top fills what is left.
  const places = ranked(models, "score", WORKS[0]);
  for (const one of byScore) {
    const place = places.indexOf(one) + 1;
    if (found.size >= most || place > NEAR_TOP) break;
    if (isNew(one, now) && !found.has(one)) add(one, `New, and number ${place} by overall score`);
  }
  return [...found].map(([model, why]) => ({ model, why })).slice(0, most);
}

export type Order = "score" | "used" | "new";
/** The list in an order. By score, only models that have that score. */
export function ranked<M extends Model>(models: readonly M[], order: Order, work: Work): readonly M[] {
  if (order === "used") return [...models].sort((a, b) => a.used - b.used);
  if (order === "new") return models.filter((one) => one.added !== null).sort((a, b) => b.added! - a.added! || a.used - b.used);
  return models.filter((one) => one.scores[work.id] !== undefined).sort((a, b) => b.scores[work.id]! - a.scores[work.id]! || a.used - b.used);
}
/** The free models, the ones that are up first, and the best by overall score first within each. */
export function freeFirst<M extends Model>(models: readonly M[]): readonly M[] {
  // One OpenRouter didn't speak of may well work, so only one known to fail goes down.
  const fails = ({ free }: M) => Number((free?.up ?? 100) < WORKING);
  return models.filter((one) => one.free !== null).sort((a, b) => fails(a) - fails(b) || (overall(b) ?? -1) - (overall(a) ?? -1) || a.used - b.used);
}
/** Whether every word of `text` is in the model's name, maker or id. */
export const matches = (model: Model, text: string) => {
  const all = `${model.name} ${model.maker} ${model.id}`.toLowerCase();
  return text.toLowerCase().split(/\s+/).every((word) => all.includes(word));
};
