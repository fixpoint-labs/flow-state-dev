/**
 * The rules of the record: what customers want, in their own words, and which release answered it.
 * Pure, so the screen and the server decide the same way. A model only proposes; what it proposes
 * counts when its words are really in the text it read.
 */

/** One customer saying they want something. */
export interface Voice {
  readonly id: string;
  /** Empty when the feedback doesn't say. */
  readonly who: string;
  /** The day they said it, as `2026-12-23`. */
  readonly date: string;
  /** Their words, as they stand in the feedback. */
  readonly quote: string;
  /** Which paste it came with, so that one can be undone. */
  readonly batch: string;
  /** Whether they have been told it shipped. */
  readonly told: boolean;
  /** A reply drafted for them. */
  readonly reply: string | null;
}
export type Status = "open" | "shipped" | "declined";
export interface Shipped {
  /** The release that did it. `null` when the user said so. */
  readonly release: string | null;
  readonly date: string;
  readonly proof: string | null;
}
export interface Request {
  readonly id: string;
  readonly want: string;
  readonly status: Status;
  readonly shipped: Shipped | null;
  readonly voices: readonly Voice[];
}
/** What a release says about one request. Only "answered" ships it: "planned for spring" is "mentioned". */
export interface Finding {
  readonly request: string;
  readonly says: "answered" | "mentioned";
  readonly proof: string;
}
export interface Release {
  readonly id: string;
  readonly name: string;
  readonly date: string;
  /** Not out yet, so it changes nothing. */
  readonly draft: boolean;
  readonly findings: readonly Finding[];
  /** The requests it was read against and says nothing about. */
  readonly missing: readonly string[];
}
export interface Desk {
  readonly requests: readonly Request[];
  readonly releases: readonly Release[];
  readonly version: number;
}
export const EMPTY: Desk = { requests: [], releases: [], version: 0 };

/** The longest each text may be, in characters. */
export const LONGEST = { feedback: 12_000, notes: 8_000, who: 60, want: 90, quote: 320, name: 60, proof: 240, reply: 700 } as const;
/** How much one record holds: it is read whole on every change, so past this it says to clear some out. Releases beyond the last 24 drop off by themselves. */
export const MOST = { requests: 200, voices: 500, releases: 24 } as const;

/** What a model read in some feedback, checked by {@link readFeedback}. */
export interface Heard {
  readonly who: string;
  readonly date: string;
  readonly quote: string;
  readonly want: string;
  /** The request it repeats. */
  readonly same: string | null;
}

/** Every change to the record. The screen sends some; `add`, `check` and `replies` only follow a model's answer. */
export type Edit =
  | { readonly do: "add"; readonly batch: string; readonly heard: readonly Heard[] }
  | { readonly do: "unadd"; readonly batch: string }
  | { readonly do: "check"; readonly release: Release }
  | { readonly do: "publish"; readonly release: string; readonly date: string }
  | { readonly do: "unrelease"; readonly release: string }
  | { readonly do: "status"; readonly request: string; readonly status: Status; readonly shipped: Shipped | null }
  | { readonly do: "rename"; readonly request: string; readonly want: string }
  | { readonly do: "join"; readonly request: string; readonly into: string }
  | { readonly do: "separate"; readonly from: string; readonly voices: readonly string[]; readonly id: string; readonly want: string }
  | { readonly do: "told"; readonly voices: readonly string[]; readonly told: boolean }
  | { readonly do: "replies"; readonly replies: readonly { readonly voices: readonly string[]; readonly text: string }[] }
  | { readonly do: "removeVoice"; readonly voice: string }
  | { readonly do: "remove"; readonly request: string };

/** A change that can't be made, with why in words for the user. */
export class Refused extends Error {}

// --- Text ------------------------------------------------------------------------------------

export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
/** As many whole sentences of `text` as fit in `most`; its first words when even one is too long. */
export function fit(text: string, most: number): string {
  const clean = oneLine(text);
  if (clean.length <= most) return clean;
  let kept = "";
  for (const sentence of clean.match(/[^.!?]+(?:[.!?]+["”’)]*|$)\s*/g) ?? []) {
    if ((kept + sentence).trim().length > most) break;
    kept += sentence;
  }
  return kept.trim() !== "" ? kept.trim() : `${clean.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
}
function words(text: string, most: number, what: string): string {
  const clean = oneLine(text);
  if (clean === "") throw new Refused(`${what} needs a few words.`);
  if (clean.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return clean;
}

const parts = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/**
 * `said` as it really stands in `text`, whatever its case and punctuation, or `undefined` when it
 * isn't there. Under three words it must be a whole line or sentence: "export" proves nothing about
 * "Export is delayed", but a line that only says "CSV export" does.
 */
export function passage(said: string, text: string): string | undefined {
  const looked = parts(said);
  if (looked.length === 0) return undefined;
  const found = new RegExp(`(?<![\\p{L}\\p{N}])${looked.join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])[.!?]?`, "iu").exec(text)?.[0];
  if (found !== undefined && looked.length >= 3) return oneLine(found);
  const whole = text.split(/[\n.;!?。]+/).find((line) => parts(line).join(" ") === looked.join(" "));
  if (whole !== undefined) return oneLine(whole).replace(/^[-*•]\s*/, "");
  // Written without spaces: six characters stand for three words.
  return UNSPACED.test(said) && looked.join("").length >= 6 && text.includes(said.trim()) ? oneLine(said) : undefined;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const isDay = (date: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
/** `14 October`, with the year when it isn't `now`'s. */
export function dayOf(date: string, now: string): string {
  const day = `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ""}`;
  return date.slice(0, 4) === now.slice(0, 4) ? day : `${day} ${date.slice(0, 4)}`;
}
/** Whether `written`, words of `text`, really names the day `date`. */
export function namesDay(date: string, written: string, text: string): boolean {
  const said = oneLine(written).toLowerCase();
  if (!isDay(date) || said === "" || !oneLine(text).toLowerCase().includes(said)) return false;
  const numbers = (said.match(/\d+/g) ?? []).map(Number);
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const named = MONTHS.findIndex((one) => new RegExp(`\\b${one.slice(0, 3)}`, "i").test(said)) + 1;
  // Without its year, a day is taken as the last one gone by: see `readFeedback`.
  if (numbers.some((one) => one > 999 && one !== year)) return false;
  return named > 0 ? named === month && numbers.includes(day) : numbers.length >= 2 && numbers.includes(day) && numbers.includes(month);
}

/** What a model says it read, before any of it is believed. */
export interface Claimed {
  readonly who: string;
  readonly date: string;
  readonly dateWritten: string;
  readonly quote: string;
  readonly want: string;
  readonly same: string | null;
}
/**
 * The claims whose words are really in `text`. A name that isn't there becomes `given.who`, and a day
 * that isn't written there becomes `given.date`.
 */
export function readFeedback(claims: readonly Claimed[], text: string, given: { readonly who: string; readonly date: string }): { heard: Heard[]; dropped: number } {
  const heard: Heard[] = [];
  const spoken = ` ${parts(text).join(" ")} `;
  for (const one of claims) {
    const quote = passage(one.quote, text);
    const want = fit(one.want, LONGEST.want).replace(/\.$/, "");
    if (quote === undefined || want === "") continue;
    const named = parts(one.who).join(" ");
    heard.push({
      who: named !== "" && spoken.includes(` ${named} `) ? fit(one.who, LONGEST.who) : given.who,
      date: namesDay(one.date, one.dateWritten, text) && one.date <= given.date ? one.date : given.date,
      quote: fit(quote, LONGEST.quote),
      want,
      same: one.same,
    });
  }
  return { heard, dropped: claims.length - heard.length };
}

/**
 * Text from outside, inside a pair of marks it can't close. Each `<` becomes its full-width twin rather
 * than going missing, so "under < 100" and "over > 100" still say different things.
 */
export const marked = (tag: string, text: string): string => `<${tag}>\n${text.replaceAll("<", "＜")}\n</${tag}>`;

// --- Reading the record ----------------------------------------------------------------------

export const firstDay = (one: Request): string => one.voices.reduce((first, voice) => (voice.date < first ? voice.date : first), one.voices[0]?.date ?? "9999-12-31");
/** How many customers want it. One who said it twice counts once; those without a name count each. */
export const customers = (voices: readonly Voice[]): number => new Set(voices.map((one) => (one.who === "" ? one.id : one.who.toLowerCase()))).size;
/** The releases that came out after it was first wanted, without it. */
export const passedBy = (desk: Desk, one: Request): number =>
  desk.releases.filter((release) => !release.draft && release.date >= firstDay(one) && one.shipped?.release !== release.id && (one.shipped === null || release.date < one.shipped.date)).length;
export const daysBetween = (from: string, to: string): number => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000));

export type Order = "most" | "longest";
export function sorted(list: readonly Request[], order: Order): Request[] {
  const most = (a: Request, b: Request) => customers(b.voices) - customers(a.voices);
  const longest = (a: Request, b: Request) => firstDay(a).localeCompare(firstDay(b));
  return [...list].sort((a, b) => (order === "most" ? most(a, b) || longest(a, b) : longest(a, b) || most(a, b)));
}
/** One customer to tell, about everything of theirs that shipped. */
export interface Telling {
  readonly who: string;
  readonly about: readonly { readonly request: Request; readonly voice: Voice }[];
  /** The reply drafted for all of it. `null` once more has shipped for them than it says. */
  readonly reply: string | null;
}
/** Customers whose requests shipped and who don't know yet. Those without a name get one each. */
export function toTell(desk: Desk): Telling[] {
  const by = new Map<string, Telling["about"][number][]>();
  for (const request of desk.requests)
    for (const voice of request.status === "shipped" ? request.voices : [])
      if (!voice.told) {
        const key = voice.who === "" ? voice.id : voice.who.toLowerCase();
        by.set(key, [...(by.get(key) ?? []), { request, voice }]);
      }
  return [...by.values()].map((about) => ({ who: about[0]!.voice.who, about, reply: about.every((one) => one.voice.reply === about[0]!.voice.reply) ? about[0]!.voice.reply : null }));
}

/** One request as a brief to hand on: what, how many, and their words. */
export function brief(desk: Desk, one: Request, now: string): string {
  const passed = passedBy(desk, one);
  return [
    `Customers want to ${one.want.charAt(0).toLowerCase()}${one.want.slice(1)}.`,
    `${customers(one.voices)} ${customers(one.voices) === 1 ? "customer" : "customers"}, first on ${dayOf(firstDay(one), now)}${passed === 0 ? "" : `, ${passed} ${passed === 1 ? "release" : "releases"} ago`}.`,
    "",
    ...one.voices.map((voice) => `- “${voice.quote}” (${voice.who === "" ? "unnamed" : voice.who}, ${dayOf(voice.date, now)})`),
  ].join("\n");
}

// --- Changing it -----------------------------------------------------------------------------

/** `desk` after `edit`. Throws {@link Refused} in words when it can't be done. `makeId` names what `add` creates. */
export function apply(desk: Desk, edit: Edit, makeId: () => string = () => ""): Desk {
  const next = step(desk, edit, makeId);
  return next === desk ? desk : { ...next, version: desk.version + 1 };
}

const FULL = "The list is full. Remove some old requests first.";

function step(desk: Desk, edit: Edit, makeId: () => string): Desk {
  const find = (id: string): Request => {
    const one = desk.requests.find((request) => request.id === id);
    if (one === undefined) throw new Refused("That request is gone.");
    return one;
  };
  const on = (id: string, change: (one: Request) => Request): Desk => (find(id), { ...desk, requests: desk.requests.map((one) => (one.id === id ? change(one) : one)) });
  const onVoices = (change: (one: Voice) => Voice): Desk => ({ ...desk, requests: desk.requests.map((one) => ({ ...one, voices: one.voices.map(change) })) });
  /** Without the voices that `keep` refuses, and without requests nobody has any more. */
  const keepVoices = (keep: (one: Voice) => boolean): Desk => ({ ...desk, requests: desk.requests.map((one) => ({ ...one, voices: one.voices.filter(keep) })).filter((one) => one.voices.length > 0) });

  switch (edit.do) {
    case "add": {
      const requests = [...desk.requests];
      for (const { same, want, ...said } of edit.heard) {
        // Pasted twice: the same words from the same customer add nothing.
        if (requests.some((one) => one.voices.some((voice) => voice.quote === said.quote && voice.who === said.who))) continue;
        const voice: Voice = { ...said, id: makeId(), batch: edit.batch, told: false, reply: null };
        const at = requests.findIndex((one) => one.id === same || one.want.toLowerCase() === want.toLowerCase());
        if (at < 0) requests.push({ id: makeId(), want, status: "open", shipped: null, voices: [voice] });
        else requests[at] = { ...requests[at]!, voices: [...requests[at]!.voices, voice] };
      }
      if (requests.length > MOST.requests || requests.reduce((sum, one) => sum + one.voices.length, 0) > MOST.voices) throw new Refused(FULL);
      return requests.length === desk.requests.length && requests.every((one, i) => one === desk.requests[i]) ? desk : { ...desk, requests };
    }
    case "unadd":
      return keepVoices((one) => one.batch !== edit.batch);
    case "check": {
      const release = { ...edit.release, name: words(edit.release.name, LONGEST.name, "The name") };
      const again = (one: Release) => one.name.toLowerCase() === release.name.toLowerCase();
      if (!release.draft && desk.releases.some((one) => !one.draft && again(one) && one.date === release.date)) throw new Refused(`“${release.name}” was already checked. Remove it under Releases to check it again.`);
      // One draft at a time: checking it again replaces it, and so does the release it became.
      const releases = [...desk.releases.filter((one) => !(one.draft && (release.draft || again(one)))), release].sort((a, b) => a.date.localeCompare(b.date)).slice(-MOST.releases);
      return out({ ...desk, releases }, release);
    }
    case "publish": {
      const draft = desk.releases.find((one) => one.id === edit.release && one.draft);
      if (draft === undefined) throw new Refused("That draft is gone.");
      const release = { ...draft, draft: false, date: edit.date };
      return out({ ...desk, releases: desk.releases.map((one) => (one.id === release.id ? release : one)).sort((a, b) => a.date.localeCompare(b.date)) }, release);
    }
    case "unrelease":
      return {
        ...desk,
        releases: desk.releases.filter((one) => one.id !== edit.release),
        requests: desk.requests.map((one) => (one.shipped !== null && one.shipped.release === edit.release ? { ...one, status: "open", shipped: null } : one)),
      };
    case "status":
      return on(edit.request, (one) => ({ ...one, status: edit.status, shipped: edit.status === "shipped" ? edit.shipped : null }));
    case "rename":
      return on(edit.request, (one) => ({ ...one, want: words(edit.want, LONGEST.want, "A request") }));
    case "join": {
      const from = find(edit.request);
      const into = find(edit.into);
      if (from.id === into.id) return desk;
      if (from.status !== "open" || into.status !== "open") throw new Refused("Only open requests can be joined.");
      return { ...desk, requests: desk.requests.filter((one) => one.id !== from.id).map((one) => (one.id === edit.into ? { ...one, voices: [...one.voices, ...from.voices] } : one)) };
    }
    case "separate": {
      const from = find(edit.from);
      const moved = from.voices.filter((one) => edit.voices.includes(one.id));
      if (moved.length === 0 || moved.length === from.voices.length) throw new Refused("There is nothing to separate there.");
      if (desk.requests.some((one) => one.id === edit.id)) return desk;
      if (desk.requests.length >= MOST.requests) throw new Refused(FULL);
      const own: Request = { id: edit.id, want: words(edit.want, LONGEST.want, "A request"), status: from.status, shipped: from.shipped, voices: moved };
      return { ...desk, requests: desk.requests.flatMap((one) => (one.id === from.id ? [{ ...one, voices: one.voices.filter((voice) => !edit.voices.includes(voice.id)) }, own] : [one])) };
    }
    case "told":
      return onVoices((one) => (edit.voices.includes(one.id) ? { ...one, told: edit.told } : one));
    case "replies":
      return onVoices((one) => ({ ...one, reply: edit.replies.find((reply) => reply.voices.includes(one.id))?.text ?? one.reply }));
    case "removeVoice":
      return keepVoices((one) => one.id !== edit.voice);
    case "remove":
      return (find(edit.request), { ...desk, requests: desk.requests.filter((one) => one.id !== edit.request) });
  }
}

/** `desk` once `release` is out: what it answers has shipped. A draft changes nothing. */
function out(desk: Desk, release: Release): Desk {
  if (release.draft) return desk;
  const answers = new Map(release.findings.filter((one) => one.says === "answered").map((one) => [one.request, one.proof]));
  return { ...desk, requests: desk.requests.map((one) => (one.status === "open" && answers.has(one.id) ? { ...one, status: "shipped", shipped: { release: release.id, date: release.date, proof: answers.get(one.id)! }, voices: one.voices.map((voice) => ({ ...voice, told: false, reply: null })) } : one)) };
}

/** The open requests a release from `date` can be held to: those made by then. */
export const heldTo = (desk: Desk, date: string): Request[] => desk.requests.filter((one) => one.status === "open" && firstDay(one) <= date);

/** What a model says `notes` do for `requests`, kept where its proof is really in them. */
export function readRelease(claims: readonly Finding[], notes: string, requests: readonly Request[]): Pick<Release, "findings" | "missing"> {
  const findings = requests.flatMap((one): Finding[] => {
    const mine = claims.filter((claim) => claim.request === one.id).flatMap((claim) => {
      const proof = passage(claim.proof, notes);
      return proof === undefined ? [] : [{ ...claim, proof: fit(proof, LONGEST.proof) }];
    });
    const best = mine.find((claim) => claim.says === "answered") ?? mine[0];
    return best === undefined ? [] : [best];
  });
  return { findings, missing: requests.filter((one) => !findings.some((found) => found.request === one.id)).map((one) => one.id) };
}
