/**
 * The rules of the group: what the six remember, what counts as settled, and when one walks out.
 *
 * Pure, and shared: the server (`kit/`) applies them to the stored group and the screen draws with
 * them. It lives in `ui/` because a screen can't import from `kit/`.
 */
export type Feeling = "keen" | "fine" | "unsure" | "against";
/** A release counts against what they're waiting for. An idea never does: nothing is out yet. */
export type Kind = "release" | "idea";

/** The one thing a customer is waiting for, as they asked for it. */
export interface Ask {
  readonly topic: string;
  readonly want: string;
  /** What they had been shown when they asked. */
  readonly showId: string;
  readonly showName: string;
  readonly date: string;
  /** The releases since then that didn't settle it, by id, so telling it twice counts once. */
  readonly passed: readonly string[];
}
export interface Person {
  readonly id: string;
  readonly job: string;
  readonly uses: string;
  readonly model: string;
  readonly waiting: Ask | null;
  /** The release they walked out after. */
  readonly left: string | null;
}
export interface Talk {
  readonly you: string;
  readonly said: string;
}
export interface Answer {
  readonly who: string;
  readonly state: "thinking" | "done" | "failed";
  /** This attempt. An answer to an earlier one is dropped. */
  readonly run: string;
  /** When this attempt began, in ms. */
  readonly since: number;
  readonly said: string;
  readonly feeling: Feeling;
  readonly model: string;
  /** What this answer held against you, as it stood then. */
  readonly grudge: Ask | null;
  readonly settled: { readonly topic: string; readonly proof: string } | null;
  readonly asked: { readonly topic: string; readonly want: string } | null;
  readonly talk: readonly Talk[];
}
export interface Show {
  readonly id: string;
  readonly name: string;
  /** The day it came out, `YYYY-MM-DD`, as the user gave it. */
  readonly date: string;
  readonly kind: Kind;
  readonly text: string;
  /** When it was really shown, in ms. */
  readonly at: number;
  readonly answers: readonly Answer[];
  /** What each was waiting for before it, so it can be taken back. */
  readonly before: readonly Pick<Person, "id" | "waiting" | "left">[];
  /** Who walked out after it, kept even once they're back. */
  readonly gone: string | null;
}
export interface Group {
  /** What the user makes. Empty until a group is started. */
  readonly product: string;
  readonly people: readonly Person[];
  /** Oldest first. */
  readonly shows: readonly Show[];
  /** What the user said the product already does. */
  readonly facts: readonly string[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

/** What a model answers with. `about` is what it found on the thing it was waiting for. */
export interface Reply {
  readonly said: string;
  readonly feeling: Feeling;
  readonly about: "fixed" | "mentioned" | "absent";
  readonly proof: string;
  readonly ask: { readonly topic: string; readonly want: string } | null;
}

export const NO_GROUP: Group = { product: "", people: [], shows: [], facts: [], version: 0 };
export const LONGEST = { product: 200, name: 60, text: 4000, said: 260, topic: 24, want: 110, talk: 300, job: 48, uses: 110 } as const;
export const MOST = { shows: 12, talk: 4, facts: 12 } as const;
/** How many releases may pass over what they asked for before one walks out. */
export const PATIENCE = 3;
/** After this long without an answer, one is taken to have failed: the app was closed meanwhile, say. */
export const TOO_LONG = 150_000;

/** Why something wasn't done, in words for the user. */
export class Refused extends Error {}

export type Edit =
  | { readonly do: "start"; readonly product: string; readonly people: readonly Pick<Person, "id" | "job" | "uses" | "model">[] }
  | { readonly do: "clear" }
  | { readonly do: "show"; readonly show: Pick<Show, "id" | "name" | "date" | "kind" | "text">; readonly run: string }
  | { readonly do: "again"; readonly show: string; readonly who: string; readonly run: string }
  | { readonly do: "answer"; readonly show: string; readonly who: string; readonly run: string; readonly reply: Reply | null }
  | { readonly do: "takeBack"; readonly show: string }
  | { readonly do: "settle"; readonly who: string; readonly how: "fixed" | "have" }
  | { readonly do: "unsettle"; readonly who: string; readonly ask: Ask; readonly left: string | null; readonly fact: string | null }
  | { readonly do: "model"; readonly who: string; readonly model: string }
  | { readonly do: "talk"; readonly show: string; readonly who: string; readonly talk: Talk };

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** `text` as typed, trimmed; refused when empty or over `most`, never cut. */
function words(text: string, most: number, what: string): string {
  const clean = oneLine(text);
  if (clean === "") throw new Refused(`${what} needs a few words.`);
  if (clean.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return clean;
}

/** As many whole sentences of `text` as fit in `most`. A model's first sentence is kept to its last whole word if even that is too long. */
export function fit(text: string, most: number): string {
  const clean = oneLine(text).replace(/^["“](.*)["”]$/, "$1");
  if (clean.length <= most) return clean;
  let kept = "";
  for (const sentence of clean.match(/[^.!?]+(?:[.!?]+["”’)]*|$)\s*/g) ?? []) {
    if ((kept + sentence).trim().length > most) break;
    kept += sentence;
  }
  return kept.trim() !== "" ? kept.trim() : `${clean.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether `proof` is really in `text`, whatever the case and punctuation: three words of it, or a whole line or sentence, however short. "Export" alone proves nothing about "Export is delayed". */
export function isIn(proof: string, text: string): boolean {
  const looked = plain(proof);
  if (looked === "") return false;
  if (looked.split(" ").length >= 3 && ` ${plain(text)} `.includes(` ${looked} `)) return true;
  // Scripts written without spaces: six characters stand for three words.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(looked) && looked.length >= 6 && plain(text).includes(looked)) return true;
  return text.split(/[\n.;!?。]+/).some((line) => plain(line) === looked);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthOf = (date: string): string => MONTHS[Number(date.slice(5, 7)) - 1] ?? "";
/** `14 October`, with the year when it isn't `now`'s. */
export function dayOf(date: string, now: string): string {
  const day = `${Number(date.slice(8, 10))} ${monthOf(date)}`;
  return date.slice(0, 4) === now.slice(0, 4) ? day : `${day} ${date.slice(0, 4)}`;
}

/**
 * `said` without a month nobody told them, which is a made-up memory. It becomes `asked`, the month
 * they really asked in, when there is one; else its sentence goes, unless that is all they said.
 */
export function withoutWrongMonths(said: string, told: string, asked?: string): string {
  const known = MONTHS.filter((month) => new RegExp(`\\b${month}\\b`).test(told));
  const unknown = MONTHS.filter((month) => !known.includes(month));
  if (unknown.length === 0) return said;
  const wrong = () => new RegExp(`\\b((?:in|since|from|last|early|late|mid|until|by) )(${unknown.join("|")})\\b`, "gi");
  if (asked !== undefined) return said.replace(wrong(), (_all, before: string, month: string) => before + (month === month.toLowerCase() ? asked.toLowerCase() : asked));
  const kept = (said.match(/[^.!?]+(?:[.!?]+["”’)]*|$)\s*/g) ?? [said]).filter((sentence) => !wrong().test(sentence)).join("").trim();
  return kept === "" ? said : kept;
}

const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];
/** Whether `answer` is still on its way at `now`. */
export const thinking = (answer: Answer, now: number): boolean => answer.state === "thinking" && now - answer.since < TOO_LONG;
export const stillAnswering = (group: Group, now: number): boolean => last(group.shows)?.answers.some((one) => thinking(one, now)) ?? false;

const begin = (who: Person, run: string, now: number): Answer => ({ who: who.id, state: "thinking", run, since: now, said: "", feeling: "unsure", model: who.model, grudge: null, settled: null, asked: null, talk: [] });
const isDay = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));

/** Once everyone has answered a release, the one who has waited longest walks out, if their patience is gone. One a release at most. */
function walkOut(group: Group, show: Show): Group {
  if (show.kind !== "release" || show.answers.some((one) => one.state === "thinking") || show.gone !== null) return group;
  const gone = group.people
    .filter((one) => one.left === null && one.waiting !== null && one.waiting.passed.length >= PATIENCE && one.waiting.passed.includes(show.id))
    .sort((a, b) => b.waiting!.passed.length - a.waiting!.passed.length || a.waiting!.date.localeCompare(b.waiting!.date))[0];
  if (gone === undefined) return group;
  return {
    ...group,
    people: group.people.map((one) => (one.id === gone.id ? { ...one, left: show.id } : one)),
    shows: group.shows.map((one) => (one.id === show.id ? { ...one, gone: gone.id } : one)),
  };
}

/** `group` after `edit`, made at `now`. Throws {@link Refused} in words when it can't be done. */
export function apply(group: Group, edit: Edit, now: number): Group {
  const next = step(group, edit, now);
  return next === group ? group : { ...next, version: group.version + 1 };
}

function step(group: Group, edit: Edit, now: number): Group {
  if (edit.do === "start") {
    if (group.product !== "") throw new Refused(`You already have a group, for “${group.product}”.`);
    return { ...group, product: words(edit.product, LONGEST.product, "What you make"), people: edit.people.map((one) => ({ ...one, waiting: null, left: null })), shows: [], facts: [] };
  }
  if (group.product === "") throw new Refused("There is no group yet.");
  if (edit.do === "clear") return { ...NO_GROUP, version: group.version };

  const onPerson = (id: string, change: (one: Person) => Person): Group => {
    if (!group.people.some((one) => one.id === id)) throw new Refused("That customer isn't in the group.");
    return { ...group, people: group.people.map((one) => (one.id === id ? change(one) : one)) };
  };
  const latest = last(group.shows);

  switch (edit.do) {
    case "show": {
      if (stillAnswering(group, now)) throw new Refused("They're still answering the last one.");
      const { id, name, date, kind } = edit.show;
      const text = edit.show.text.trim();
      if (text === "") throw new Refused("Paste something for them to read.");
      if (text.length > LONGEST.text) throw new Refused(`That's more than they'll read. Keep it under ${LONGEST.text} characters.`);
      if (!isDay(date)) throw new Refused("Pick the day it came out.");
      if (Date.parse(date) > now + 86_400_000) throw new Refused("That day hasn't come yet. Show it as an idea, dated today.");
      if (latest !== undefined && date < latest.date) throw new Refused(`They've already seen “${latest.name}” from ${dayOf(latest.date, date)}. Show them things in the order they came out.`);
      const show: Show = {
        id,
        name: words(name, LONGEST.name, "The name"),
        date,
        kind,
        text,
        at: now,
        answers: group.people.map((one) => begin(one, edit.run, now)),
        before: group.people.map(({ id: who, waiting, left }) => ({ id: who, waiting, left })),
        gone: null,
      };
      return { ...group, shows: [...group.shows, show].slice(-MOST.shows) };
    }
    case "again": {
      const answer = latest?.id === edit.show ? latest.answers.find((one) => one.who === edit.who) : undefined;
      if (latest === undefined || answer === undefined) throw new Refused("They've moved on to a later one.");
      if (answer.state === "done" || thinking(answer, now)) throw new Refused("They've already answered, or are about to.");
      const who = group.people.find((one) => one.id === edit.who)!;
      return withAnswer(group, latest, begin(who, edit.run, now));
    }
    case "answer": {
      // Taken back, asked again since, or so late that they moved on: this one no longer counts.
      const show = latest?.id === edit.show ? latest : undefined;
      const answer = show?.answers.find((one) => one.who === edit.who);
      if (show === undefined || answer === undefined || answer.run !== edit.run || answer.state !== "thinking") return group;
      const done = edit.reply === null ? withAnswer(group, show, { ...answer, state: "failed" }) : react(group, show, answer, edit.reply);
      return walkOut(done, done.shows.find((one) => one.id === show.id)!);
    }
    case "takeBack": {
      if (latest?.id !== edit.show) throw new Refused("Only the last thing you showed them can be taken back.");
      return {
        ...group,
        shows: group.shows.slice(0, -1),
        people: group.people.map((one) => {
          const was = latest.before.find((before) => before.id === one.id);
          return was === undefined ? one : { ...one, waiting: was.waiting, left: was.left };
        }),
      };
    }
    case "settle": {
      const person = group.people.find((one) => one.id === edit.who);
      if (person === undefined || person.waiting === null) throw new Refused("They aren't waiting for anything any more.");
      const ask = person.waiting;
      const settled = onPerson(edit.who, (one) => ({ ...one, waiting: null, left: null }));
      return {
        ...settled,
        facts: edit.how === "have" ? [...group.facts.filter((fact) => fact !== ask.want), ask.want].slice(-MOST.facts) : group.facts,
        // Taking releases back mustn't bring back what was settled since.
        shows: group.shows.map((show) => ({ ...show, before: show.before.map((was) => (was.id === edit.who && was.waiting?.showId === ask.showId ? { ...was, waiting: null, left: null } : was)) })),
      };
    }
    case "unsettle": {
      const person = group.people.find((one) => one.id === edit.who);
      if (person?.waiting !== null) throw new Refused("They're already waiting for something else.");
      const back = onPerson(edit.who, (one) => ({ ...one, waiting: edit.ask, left: edit.left }));
      return {
        ...back,
        facts: group.facts.filter((fact) => fact !== edit.fact),
        // As it stood before each one since they asked, for taking those back.
        shows: group.shows.map((show, i) => {
          if (i <= group.shows.findIndex((one) => one.id === edit.ask.showId)) return show;
          const later = group.shows.slice(i).map((one) => one.id);
          const was = { id: edit.who, waiting: { ...edit.ask, passed: edit.ask.passed.filter((id) => !later.includes(id)) }, left: edit.left !== null && later.includes(edit.left) ? null : edit.left };
          return { ...show, before: show.before.map((one) => (one.id === edit.who ? was : one)) };
        }),
      };
    }
    case "model":
      return onPerson(edit.who, (one) => ({ ...one, model: edit.model }));
    case "talk": {
      const show = group.shows.find((one) => one.id === edit.show);
      const answer = show?.answers.find((one) => one.who === edit.who);
      if (show === undefined || answer === undefined) throw new Refused("That conversation is gone.");
      return withAnswer(group, show, { ...answer, talk: [...answer.talk, edit.talk].slice(-MOST.talk) });
    }
  }
}

const withAnswer = (group: Group, show: Show, answer: Answer): Group => ({
  ...group,
  shows: group.shows.map((one) => (one.id === show.id ? { ...one, answers: one.answers.map((was) => (was.who === answer.who ? answer : was)) } : one)),
});

/** What one customer's reply does to the record. The model says how it feels; what it still holds against you is worked out here. */
function react(group: Group, show: Show, answer: Answer, reply: Reply): Group {
  const person = group.people.find((one) => one.id === answer.who)!;
  const held = person.waiting;
  const settled = held !== null && show.kind === "release" && reply.about === "fixed" && isIn(reply.proof, show.text);
  const passed = held !== null && !settled && show.kind === "release" && !held.passed.includes(show.id) ? { ...held, passed: [...held.passed, show.id] } : held;
  const topic = oneLine(reply.ask?.topic ?? "").toLowerCase();
  const asked = (held === null || settled) && reply.ask !== null && topic !== "" && oneLine(reply.ask.want) !== "" ? { topic: fit(topic, LONGEST.topic), want: fit(reply.ask.want, LONGEST.want).replace(/\.$/, "") } : null;
  const waiting: Ask | null = settled || held === null ? (asked === null ? null : { ...asked, showId: show.id, showName: show.name, date: show.date, passed: [] }) : passed;
  const done: Answer = {
    ...answer,
    state: "done",
    said: fit(reply.said, LONGEST.said),
    feeling: reply.feeling,
    grudge: settled || show.kind === "idea" ? null : passed,
    settled: settled ? { topic: held.topic, proof: fit(reply.proof, 160) } : null,
    asked,
  };
  const after = withAnswer(group, show, done);
  return { ...after, people: after.people.map((one) => (one.id === person.id ? { ...one, waiting, left: settled ? null : one.left } : one)) };
}

/** Whether what an answer held against you has been settled since, by hand. */
export const settledSince = (person: Person, answer: Answer): boolean => (answer.grudge?.passed.length ?? 0) > 0 && person.waiting?.showId !== answer.grudge!.showId;

/** The edit that undoes settling `person`'s request by hand. It forgets the fact only if settling is what added it. */
export function unsettling(group: Group, person: Person & { readonly waiting: Ask }, how: "fixed" | "have"): Extract<Edit, { do: "unsettle" }> {
  const { want } = person.waiting;
  return { do: "unsettle", who: person.id, ask: person.waiting, left: person.left, fact: how === "have" && !group.facts.includes(want) ? want : null };
}

/** How one looks at you: 0 at ease, 1 waiting, 2 arms crossed, 3 gone. */
export function mood(person: Person): 0 | 1 | 2 | 3 {
  if (person.left !== null) return 3;
  const strikes = person.waiting?.passed.length ?? 0;
  return strikes === 0 ? 0 : strikes === 1 ? 1 : 2;
}

const COUNT = ["no", "one", "two", "three", "four", "five", "six"];
export const count = (n: number): string => COUNT[n] ?? String(n);
export const since = (ask: Ask): string => (ask.passed.length === 0 ? "Just asked" : `${ask.passed.length} ${ask.passed.length === 1 ? "release" : "releases"} since`);

/** Who has waited longest, those who left first. */
export const waitingLongest = (group: Pick<Group, "people">): readonly (Person & { waiting: Ask })[] =>
  group.people
    .filter((one): one is Person & { waiting: Ask } => one.waiting !== null && one.waiting.passed.length > 0)
    .sort((a, b) => Number(b.left !== null) - Number(a.left !== null) || b.waiting.passed.length - a.waiting.passed.length || a.waiting.date.localeCompare(b.waiting.date));

/** `models` dealt to `n` seats: a different one each while they last, and different makers before two of one maker. */
export function deal(models: readonly string[], n: number): string[] {
  const makerOf = (id: string) => id.slice(id.indexOf(":") + 1).split("/")[0]!;
  const byMaker = new Map<string, string[]>();
  for (const id of new Set(models)) byMaker.set(makerOf(id), [...(byMaker.get(makerOf(id)) ?? []), id]);
  const order: string[] = [];
  for (let i = 0; [...byMaker.values()].some((list) => i < list.length); i += 1) for (const list of byMaker.values()) if (i < list.length) order.push(list[i]!);
  return order.length === 0 ? [] : Array.from({ length: n }, (_, i) => order[i % order.length]!);
}
/** A model's id as people say it: `anthropic/claude-sonnet-5-5` is "Sonnet 5.5", as Teammates says it. */
export function modelName(id: string): string {
  const words: string[] = [];
  for (const part of id.slice(id.lastIndexOf("/") + 1).replace(/\[[^\]]*\]$/, "").replace(/[-@]\d{8}$/, "").split(/[-_ ]+/)) {
    const end = words.length - 1;
    if (part === "" || part.toLowerCase() === "claude") continue;
    if (/^\d+(\.\d+)*$/.test(part) && end >= 0 && /\d$/.test(words[end]!)) words[end] += `.${part}`;
    else if (/^\d/.test(part) && words[end] === "GPT") words[end] += `-${part}`;
    else words.push(part.toLowerCase() === "gpt" ? "GPT" : part.charAt(0).toUpperCase() + part.slice(1));
  }
  return words.length === 0 ? id : words.join(" ");
}
