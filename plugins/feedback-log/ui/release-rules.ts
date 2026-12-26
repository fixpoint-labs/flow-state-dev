/** What a release answered, and who hears of it, as pure rules. A model proposes; the line it points at has to stand in the notes. */
import { askedOf, byDate, clip, customerRoots, dayAt, find, type Finding, groupBy, LONGEST, type Log, MOST, oneLine, peopleOf, type Proof, proofOf, Refused, type Release, SHORTEST_QUOTE, type Theme, themeRoots, toldOf } from "./rules";

const BULLET = /^\s*(?:[-*•+]|\d+[.)])\s+/;
const bare = (line: string): string => oneLine(line.replace(/^\s*#+\s*/, "").replace(BULLET, "").replace(/[*_`]{2,}/g, ""));

/**
 * The whole line of `notes` that holds `words`, and the heading over it, so that a "planned for
 * spring" on either is in sight. In a long paragraph, the sentences around the words.
 */
export function lineOf(notes: string, words: string): { proof: string; under: string } | undefined {
  const place = find(notes, words);
  if (place === undefined) return undefined;
  const from = notes.lastIndexOf("\n", place.start - 1) + 1;
  const next = notes.indexOf("\n", place.end);
  const line = notes.slice(from, next === -1 ? undefined : next);
  if (place.end - place.start < SHORTEST_QUOTE && bare(line).length > place.end - place.start + 1) return undefined;
  let proof = line;
  if (line.length > LONGEST.proof) {
    const [before, after] = [notes.slice(from, place.start), notes.slice(place.end, from + line.length)];
    const start = Math.max(...[". ", "! ", "? "].map((end) => before.lastIndexOf(end)));
    proof = `${start === -1 ? before : before.slice(start + 2)}${notes.slice(place.start, place.end)}${/^.*?[.!?](?=\s|$)/s.exec(after)?.[0] ?? after}`;
  }
  return { proof: clip(bare(proof), LONGEST.proof), under: clip(headingsOver(notes.slice(0, from), BULLET.test(line)).join(" › "), LONGEST.proof / 2) };
}
/** The headings over what follows `above`, the outermost first: "Coming next" counts for everything in it. */
function headingsOver(above: string, listed: boolean): string[] {
  const lines = above.split("\n");
  const out: string[] = [];
  let level = Infinity;
  const empty = (i: number) => i < 0 || lines[i]!.trim() === "";
  for (let i = lines.length - 1; i >= 0 && level > 1; i -= 1) {
    let line = lines[i]!;
    let its = /^\s*(#+)\s/.exec(line)?.[1]!.length;
    const ruled = /^\s*(=|-){3,}\s*$/.exec(line);
    if (ruled !== null) {
      // A line drawn under a heading, or only a line.
      if (empty(i - 1) || BULLET.test(lines[i - 1]!)) continue;
      line = lines[(i -= 1)]!;
      its = ruled[1] === "=" ? 1 : 2;
    }
    if (line.trim() === "") continue;
    // An unmarked line is a heading over a list, or over the lines right under it when it is the first of them.
    const plain = level === Infinity && !BULLET.test(line) && (/:\s*$/.test(line) || (listed ? !/^\s/.test(line) : empty(i - 1) && line.trim().length <= 60 && !/[.!?,;]\s*$/.test(line)));
    if (its === undefined ? !plain : its >= level) continue;
    // Under a plain one, any marked heading still counts.
    level = its ?? 7;
    out.unshift(bare(line).replace(/:$/, ""));
  }
  return out;
}

/** The themes a release is held against: open ones somebody asked for. */
export function heldAgainst(log: Log): Theme[] {
  const root = themeRoots(log);
  const asked = new Set(log.requests.filter((one) => one.state === "counted" && one.theme !== null).map((one) => root(one.theme!)?.id));
  return log.themes.filter((one) => one.into === null && one.state === "open" && asked.has(one.id));
}
/** Refuse a check that can't come to anything, before a model is asked. */
export function checkable(log: Log, release: Pick<Release, "id" | "on">, now: number): Theme[] {
  if (log.releases.some((one) => one.id === release.id)) throw new Refused("That release has been checked.");
  // A day ahead is today somewhere.
  if (release.on !== null && release.on > dayAt(now + 86_400_000)) throw new Refused("That day hasn't come yet. Check it as not out yet.");
  const themes = heldAgainst(log);
  if (themes.length === 0) throw new Refused("There is no open theme to check it against.");
  return themes;
}
/** Keep a check: what a model says, where the notes have the words. */
export function checked(log: Log, release: Pick<Release, "id" | "title" | "on" | "against">, notes: string, claims: readonly Pick<Finding, "theme" | "says" | "proof">[]): Log {
  if (log.releases.some((one) => one.id === release.id)) return log;
  const findings = release.against.flatMap((theme): Finding[] => {
    const real = claims.filter((one) => one.theme === theme).flatMap((one) => {
      const line = lineOf(notes, one.proof);
      return line === undefined ? [] : [{ theme, says: one.says, ...line }];
    });
    const best = real.find((one) => one.says === "answered") ?? real[0];
    return best === undefined ? [] : [best];
  });
  return { ...log, releases: [{ ...release, title: clip(release.title, LONGEST.title) || "Release", findings }, ...log.releases].slice(0, MOST.releases) };
}

export interface FoundTheme {
  readonly id: string;
  readonly title: string;
  readonly state: Theme["state"];
  readonly customers: number;
  readonly proof: string;
  readonly under: string;
}
export interface ReleasePage {
  readonly release: Pick<Release, "id" | "title" | "on">;
  readonly answered: readonly FoundTheme[];
  readonly mentioned: readonly FoundTheme[];
  readonly missing: readonly FoundTheme[];
  /** Customers who asked for what it shipped and don't know yet. */
  readonly toTell: number;
  readonly version: number;
}
export function releasePage(log: Log, id: string): ReleasePage | null {
  const release = log.releases.find((one) => one.id === id);
  if (release === undefined) return null;
  const [root, customer] = [themeRoots(log), customerRoots(log)];
  const asked = groupBy(log.requests.filter((one) => one.state === "counted" && one.customer !== null), (one) => (one.theme === null ? undefined : root(one.theme)?.id));
  const askers = (theme: string) => new Set((asked.get(theme) ?? []).map((one) => customer(one.customer!)!.id));
  const seen = new Set<string>();
  const lines = (list: readonly Pick<Finding, "theme" | "proof" | "under">[]) =>
    list
      .flatMap(({ theme: its, proof, under }): FoundTheme[] => {
        const theme = root(its);
        if (theme === undefined || seen.has(theme.id)) return [];
        seen.add(theme.id);
        return [{ id: theme.id, title: theme.title, state: theme.state, customers: askers(theme.id).size, proof, under }];
      })
      .sort((a, b) => b.customers - a.customers || a.title.localeCompare(b.title));
  const answered = lines(release.findings.filter((one) => one.says === "answered"));
  const mentioned = lines(release.findings.filter((one) => one.says === "mentioned"));
  const missing = lines(release.against.map((theme) => ({ theme, proof: "", under: "" })));
  const shippedHere = new Set(answered.map((one) => one.id));
  return { release: { id, title: release.title, on: release.on }, answered, mentioned, missing, toTell: letters(log).filter((one) => one.about.some((each) => shippedHere.has(each.theme.id))).length, version: log.version };
}

/** One customer to tell, about everything of theirs that shipped. */
export interface Letter {
  readonly id: string;
  readonly name: string;
  readonly people: readonly { readonly name: string; readonly email: string }[];
  readonly about: readonly {
    readonly theme: { readonly id: string; readonly title: string };
    readonly quote: string;
    readonly date: string | null;
    /** What they said about it after it shipped, which may be a fault in it. */
    readonly since: string | null;
    readonly proof: Proof | null;
  }[];
  readonly reply: string | null;
  /** Other themes have shipped for them, or been told or reopened, since the reply was written. */
  readonly changed: boolean;
}
export function letters(log: Log): Letter[] {
  const [root, customer] = [themeRoots(log), customerRoots(log)];
  const told = toldOf(log);
  const out = new Map<string, { id: string; name: string; people: Letter["people"]; about: Letter["about"][number][] }>();
  const asked = groupBy(log.requests.filter((one) => one.state === "counted" && one.customer !== null), (one) => customer(one.customer!)!.id);
  for (const [id, requests] of asked) {
    for (const [its, list] of groupBy([...requests].sort(byDate), (one) => (one.theme === null ? undefined : root(one.theme)?.id))) {
      const theme = root(its)!;
      if (theme.state !== "shipped" || told(theme).has(id)) continue;
      if (!out.has(id)) out.set(id, { id, name: customer(id)!.name, people: peopleOf(requests), about: [] });
      out.get(id)!.about.push({ theme: { id: theme.id, title: theme.title }, ...askedOf(theme, list), proof: proofOf(log, theme) });
    }
  }
  return [...out.values()]
    .map((one) => {
      const now = one.about.map(({ theme }) => theme.id);
      const reply = log.replies.find((each) => customer(each.customer)?.id === one.id);
      const its = new Set(reply?.themes.map((theme) => root(theme)?.id));
      // One about things they were told of long ago is done with.
      const live = reply !== undefined && now.some((theme) => its.has(theme));
      return { ...one, reply: live ? reply.text : null, changed: live && (its.size !== now.length || now.some((theme) => !its.has(theme))) };
    })
    .sort((a, b) => b.about.length - a.about.length || a.name.localeCompare(b.name));
}
