/** What a report is, and the rules that need no model: weeks, which pull requests count as what, and what a model's line must pass. */

export const SECTIONS = ["can", "fixed", "careful"] as const;
export type Section = (typeof SECTIONS)[number];
/** What a title says a pull request is. The last four change nothing a user of the project would notice. */
export const KINDS = ["added", "fixed", "changed", "plan", "tests", "docs", "upkeep"] as const;
export type Kind = (typeof KINDS)[number];

export interface Pull {
  readonly n: number;
  readonly title: string;
}
export interface Merged extends Pull {
  readonly kind: Kind;
  /** When it was merged, and the part of the project most of its lines are in. Null when that wasn't kept or read. */
  readonly at: number | null;
  readonly area: string | null;
}
export interface Line {
  readonly section: Section;
  readonly text: string;
  readonly pulls: readonly number[];
}
export interface Report {
  readonly repository: string;
  readonly week: string;
  /** The default branch: what counts as shipped. */
  readonly branch: string;
  /** When GitHub was read. Before the week's end, the report covers the week so far. */
  readonly at: number;
  /** What reached the default branch, newest first, also by way of another branch. `total` can be more than are listed. */
  readonly merged: readonly Merged[];
  readonly total: number;
  /** Merged into another branch, and not seen in the default one. */
  readonly aside: readonly Pull[];
  readonly asideTotal: number;
  readonly lines: readonly Line[];
  /** Open pull requests when the report was made. Null for a week too long ago for that to say anything about it. */
  readonly open: { readonly total: number; readonly drafts: number; readonly still: readonly (Pull & { readonly since: number })[]; readonly stillTotal: number } | null;
  /** `titles`: the model gave nothing to use. `none`: there was nothing for it to read. */
  readonly wording: "model" | "titles" | "none";
  /** GitHub said that its own answer may be incomplete. */
  readonly partial: boolean;
  /** The artifact the user saved it as, in the Artifacts plugin. */
  readonly artifact: string | null;
  /** It was written again since it was saved. */
  readonly behind: boolean;
}

export const DAY = 86_400_000;
export const WEEKS_BACK = 12;
/** The most pull requests listed, and the most text a model is given, in letters. */
export const MOST = { listed: 300, read: 90_000, each: 900, still: 5, line: 240 } as const;

// --- Weeks ----------------------------------------------------------------------------------------

/** The Monday of the week `at` falls in, where this runs. */
export function weekOf(at: number): string {
  const day = new Date(at);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}
export function startOf(week: string): number {
  const [year, month, day] = week.split("-").map(Number);
  return new Date(year!, month! - 1, day!).getTime();
}
export function shift(week: string, by: number): string {
  const day = new Date(startOf(week));
  day.setDate(day.getDate() + by * 7);
  return weekOf(day.getTime());
}
export const endOf = (week: string): number => startOf(shift(week, 1));
/** Made before its week was over. */
export const isPartWeek = (report: Pick<Report, "at" | "week">): boolean => report.at < endOf(report.week);

// --- Pull requests --------------------------------------------------------------------------------

const REPOSITORY = /^(?:(?:https?:\/\/|git@|ssh:\/\/git@)?(?:www\.)?github\.com[/:])?([a-z\d](?:[a-z\d-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/.*)?$/i;
/** `owner/name` out of what a user typed or a remote's address. */
export function repositoryIn(text: string): string | undefined {
  const found = REPOSITORY.exec(text.trim());
  return found === null || /^\.+$/.test(found[2]!) ? undefined : `${found[1]}/${found[2]}`;
}
export const linkTo = (repository: string, n: number): string => `https://github.com/${repository}/pull/${n}`;

const PREFIX: Readonly<Record<string, Kind>> = {
  feat: "added", feature: "added", fix: "fixed", bugfix: "fixed", hotfix: "fixed", perf: "changed",
  spec: "plan", specs: "plan", rfc: "plan", design: "plan", proposal: "plan", adr: "plan",
  test: "tests", tests: "tests", docs: "docs", doc: "docs",
  chore: "upkeep", ci: "upkeep", build: "upkeep", refactor: "upkeep", style: "upkeep", deps: "upkeep", release: "upkeep",
};
/** From a title that starts with its type (`fix(app): …`). Any other title is a change, for the model to read. */
export const kindOf = (title: string): Kind => {
  const prefix = /^\s*\[?([a-z]+)\]?(?:\([^)]*\))?!?:/i.exec(title)?.[1]?.toLowerCase();
  return prefix !== undefined && Object.hasOwn(PREFIX, prefix) ? PREFIX[prefix]! : "changed";
};
/** A title without its type and the ids of a tracker, for people. */
export function plainTitle(title: string): string {
  const words = (/^\s*\[?([a-z]+)\]?(?:\([^)]*\))?!?:\s*(.+)$/i.exec(title)?.slice(1) ?? []) as [string?, string?];
  const text = (words[0] !== undefined && Object.hasOwn(PREFIX, words[0].toLowerCase()) ? words[1]! : title)
    .replace(/^\s*[A-Z][A-Z\d]*-\d+:\s*/, "")
    .replace(/\s*\((?:[A-Z][A-Z\d]*-\d+(?:, ?)?)+\)/g, "")
    .trim();
  // A name such as `evalBlock` keeps its own first letter.
  return text === "" ? title : /^[a-z]+(?![\w./])/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}
/** Plans, tests and docs never tell the user what the product does now, so no model reads them. */
export const isRead = (kind: Kind): boolean => kind !== "plan" && kind !== "tests" && kind !== "docs";

/** Folders that only hold the parts of a project, so the part is the folder within. */
const HOLDERS = new Set(["packages", "apps", "plugins", "services", "libs", "modules", "crates", "src", "internal", "cmd", "examples"]);
const partOf = (file: string): string => {
  const folders = file.split("/").slice(0, -1);
  return folders.find((folder) => !HOLDERS.has(folder)) ?? folders.at(-1) ?? "top folder";
};
/** What tools write by the thousand lines says nothing about where people worked. */
const WRITTEN_BY_TOOLS = /(?:^|\/)(?:[\w-]*lock(?:file)?\.(?:ya?ml|json)|[\w-]+\.lock|go\.sum|[^/]+\.(?:snap|min\.js|map))$/;
/** The part of the project that most of a pull request's changed lines are in, so each counts once. */
export function areaOf(files: readonly { readonly filename: string; readonly changes: number }[]): string | null {
  const lines = new Map<string, number>();
  for (const { filename, changes } of files) if (!WRITTEN_BY_TOOLS.test(filename)) lines.set(partOf(filename), (lines.get(partOf(filename)) ?? 0) + changes);
  return [...lines].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** What a pull request's author wrote, without what tools and templates add to it. */
export function plainBody(body: string): string {
  return body
    .replace(/<!--\s*greptile[\s\S]*$/i, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<details[\s\S]*?<\/details>/gi, " ")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*[|:\s-]+$/gm, " ")
    .replace(/^\s*_?(?:Requested by|Generated (?:by|with)|Co-Authored-By|🤖).*$/gim, " ")
    .replace(/[<>]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
/** The first words of `text`, up to `most` letters, cut between words. */
export const firstWords = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most).replace(/\s+\S*$/, "")} …`);

// --- What a model's lines must pass ---------------------------------------------------------------

/** Figures and names in code marks: what a model could make up and a reader would believe. */
const claims = (text: string): string[] => [...text.matchAll(/`([^`]+)`|\d+(?:[.,:]\d+)*/g)].map((match) => match[1] ?? match[0]);
const holds = (source: string, claim: string): boolean => {
  if (!/^\d/.test(claim)) return source.toLowerCase().includes(claim.toLowerCase());
  return new RegExp(`(?<![\\d.,])${claim.replace(/[.]/g, "\\.")}(?![\\d]|[.,]\\d)`).test(source);
};

type Said = Readonly<Record<Section, readonly { readonly text: string; readonly pulls: readonly number[] }[]>>;
/**
 * The lines to keep. A line needs a pull request that the model was given, and every figure and code name in it
 * must be in the text of one it cites. One that fails goes, and its pull requests stay in the list below the report.
 */
export function kept(said: Said, given: readonly { readonly n: number; readonly text: string }[]): Line[] {
  const texts = new Map(given.map((one) => [one.n, one.text]));
  return SECTIONS.flatMap((section) => {
    const used = new Set<number>();
    return said[section].flatMap((line): Line[] => {
      const pulls = [...new Set(line.pulls)].filter((n) => texts.has(n) && !used.has(n));
      const text = line.text.replace(/\s*\(?(?:PRs? ?)?#\d+(?:, ?#\d+)*\)?/g, "").replace(/\s+/g, " ").trim().replace(/\.$/, "");
      const source = pulls.map((n) => texts.get(n)!).join("\n");
      if (pulls.length === 0 || text === "" || text.length > MOST.line || /https?:|]\(/.test(text) || !claims(text).every((claim) => holds(source, claim))) return [];
      for (const n of pulls) used.add(n);
      return [{ section, text, pulls }];
    });
  });
}

/** What reached the default branch and is in no line, by kind: the report accounts for every one. */
export function unsaid(report: Pick<Report, "merged" | "lines">): readonly { readonly kind: Kind; readonly pulls: readonly Merged[] }[] {
  const said = new Set(report.lines.flatMap((line) => line.pulls));
  return KINDS.map((kind) => ({ kind, pulls: report.merged.filter((pull) => pull.kind === kind && !said.has(pull.n)) })).filter((group) => group.pulls.length > 0);
}

// --- What the figures count -----------------------------------------------------------------------

/** The kinds in the four colours of the figures. What no user of the project would notice shares the last. */
export const TONES = ["new", "fixed", "other", "behind"] as const;
export type Tone = (typeof TONES)[number];
export const toneOf = (kind: Kind): Tone => (kind === "added" ? "new" : kind === "fixed" ? "fixed" : kind === "changed" ? "other" : "behind");

/** The pull requests of each day, Monday first, or undefined for a report from before days were kept. */
export function daysOf(report: Pick<Report, "merged">): readonly (readonly Merged[])[] | undefined {
  if (report.merged.length === 0 || report.merged.some((pull) => pull.at === null)) return undefined;
  const days: Merged[][] = Array.from({ length: 7 }, () => []);
  for (const pull of report.merged) days[(new Date(pull.at!).getDay() + 6) % 7]!.push(pull);
  return days.map(byTone);
}
/** The most areas shown by name. */
const AREAS = 6;
/** Where the pull requests went, the busiest first. The small ones, and those whose files weren't read, share the last. */
export function areasOf(report: Pick<Report, "merged">): readonly { readonly name: string; readonly pulls: readonly Merged[] }[] {
  const found = new Map<string, Merged[]>();
  for (const pull of report.merged) if (pull.area !== null) found.set(pull.area, [...(found.get(pull.area) ?? []), pull]);
  const sorted = [...found].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const named = sorted.slice(0, sorted.length === AREAS + 1 ? AREAS + 1 : AREAS);
  if (named.length < 2) return [];
  const shown = new Set(named.map(([name]) => name));
  const rest = report.merged.filter((pull) => pull.area === null || !shown.has(pull.area));
  return [...named, ...(rest.length === 0 ? [] : [["everything else", rest] as const])].map(([name, pulls]) => ({ name, pulls: byTone(pulls) }));
}
const byTone = (pulls: readonly Merged[]): Merged[] => [...pulls].sort((a, b) => TONES.indexOf(toneOf(a.kind)) - TONES.indexOf(toneOf(b.kind)) || a.n - b.n);

// --- The shelf ------------------------------------------------------------------------------------

/** A report is being made unless it has taken longer than any does: the app was closed meanwhile. */
export const MAKING = 5 * 60_000;
export interface Shelf {
  readonly repository: string | null;
  /** `total`: how many pull requests it is about. Null for one made before that was kept. */
  readonly made: readonly { readonly repository: string; readonly week: string; readonly at: number; readonly total: number | null }[];
  readonly making: { readonly week: string; readonly at: number } | null;
  /** Why the last try gave no report. */
  readonly trouble: { readonly week: string; readonly said: string; readonly at: number } | null;
}
/** The week whose report should be there and isn't: last week's, or one made before last week was over. */
export function dueWeek(shelf: Shelf, now: number): string | undefined {
  if (shelf.repository === null) return undefined;
  const last = shift(weekOf(now), -1);
  const made = shelf.made.find((one) => one.week === last && one.repository === shelf.repository);
  return made === undefined || isPartWeek(made) ? last : undefined;
}
/** The weeks a report can be made for, the newest first: this one, then `WEEKS_BACK` before it. */
export const openWeeks = (current: string): string[] => Array.from({ length: WEEKS_BACK + 1 }, (_, back) => shift(current, -back));
/** The week a page shows: the one asked for when it has a report or can get one, else last week. */
export const shownWeek = (asked: string | undefined, shelf: Shelf, current: string): string =>
  asked !== undefined && (openWeeks(current).includes(asked) || shelf.made.some((one) => one.week === asked && one.repository === shelf.repository)) ? asked : shift(current, -1);
export const isMaking = (shelf: Shelf, now: number): boolean => shelf.making !== null && now - shelf.making.at < MAKING;
