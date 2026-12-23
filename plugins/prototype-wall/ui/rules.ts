/** The wall's rules: what may be started, changed or picked, and where each version hangs. Pure, and shared by the screen and the server. */

export type BuilderId = "purist" | "showoff" | "tinkerer";
export interface Builder {
  readonly id: BuilderId;
  readonly name: string;
  readonly worker: string;
  /** What it goes for, in a few words. */
  readonly taste: string;
}
const builder = (id: BuilderId, name: string, taste: string): Builder => ({ id, name, worker: `teammates.prototype-wall-${id}`, taste });
/** The three rivals, in the order their first versions hang. */
export const BUILDERS: readonly Builder[] = [builder("purist", "Purist", "The fewest parts"), builder("showoff", "Showoff", "The one you remember"), builder("tinkerer", "Tinkerer", "Everything adjustable")];
export const builderOf = (id: BuilderId): Builder => BUILDERS.find((one) => one.id === id)!;

export interface Idea {
  readonly id: string;
  readonly text: string;
}
export interface Version {
  readonly id: string;
  readonly idea: string;
  /** Its number on its wall, from 1. Never used twice. */
  readonly number: number;
  readonly by: BuilderId;
  /** What was asked for. Empty for a first version: the idea says it. */
  readonly ask: string;
  /** The versions it was made from: none, one, or the two it mixes. */
  readonly from: readonly string[];
  /**
   * Where it is being built: one turn of a conversation (`turnOf`). Until its builder reads it, only
   * the conversation, or `task:` and its own id when no conversation has it yet.
   */
  readonly conversation: string;
  readonly state: "building" | "ready" | "failed";
  readonly title: string;
  /** What this one does differently, in the builder's words. */
  readonly note: string;
  /** Why it failed. */
  readonly why: string;
  /** When its build started, in milliseconds on the server's clock. */
  readonly since: number;
  readonly picked: boolean;
  readonly down: boolean;
}
export interface Wall {
  readonly ideas: readonly Idea[];
  readonly versions: readonly Version[];
  /** Goes up with every change, so the newer of two reads is known. */
  readonly rev: number;
}
export const NO_WALL: Wall = { ideas: [], versions: [], rev: 0 };

export const LONGEST = { idea: 140, ask: 280, title: 28, note: 90, why: 160, code: 14_000 } as const;
export const MOST = { ideas: 12, versions: 12, compared: 3 } as const;
/** The canvas every prototype is built for, in pixels. The screen scales it. */
export const STAGE = { width: 300, height: 400 } as const;
/** How long a build may take before the wall offers to try again. */
export const PATIENCE = 5 * 60_000;

/** What a builder is told of a version another turn has. */
export const ELSEWHERE = "That version is being built in another conversation. Leave it to that one.";

/** A change the rules don't allow, in words for the user. */
export class Refused extends Error {}

export interface Start {
  readonly id: string;
  readonly by: BuilderId;
  readonly ask: string;
  readonly from: readonly string[];
  readonly conversation: string;
}
export type Edit =
  | { readonly do: "start"; readonly idea: Idea; readonly versions: readonly Start[] }
  | { readonly do: "retry"; readonly id: string; readonly conversation: string }
  | { readonly do: "claim"; readonly id: string; readonly turn: Turn }
  | { readonly do: "land"; readonly id: string; readonly by: BuilderId; readonly turn: Turn; readonly title: string; readonly note: string }
  | { readonly do: "fail"; readonly conversation: string; readonly why: string }
  | { readonly do: "pick"; readonly id: string; readonly on: boolean }
  | { readonly do: "down"; readonly id: string; readonly on: boolean }
  | { readonly do: "remove"; readonly idea: string };

/** One turn of one conversation. A build that isn't pinned when its turn ends has failed; other turns there say nothing about it. */
export const turnOf = (conversation: string, request: string): string => `${conversation}/${request}`;
/** The turn a builder is in. */
export interface Turn {
  readonly conversation: string;
  readonly request: string;
  /** Whether it is a task's own conversation, which has one turn at a time. */
  readonly task: boolean;
}
/**
 * Whether `turn` may build `version`: a build it has, one opened for its conversation, one filed as a
 * task when it is a task, or one that failed. Any other is another turn's, and the user may only have
 * asked how it goes, or pressed Try again meanwhile.
 */
export const mayBuild = ({ state, conversation }: Version, turn: Turn): boolean =>
  state === "failed" || (state === "building" && (conversation === turn.conversation || conversation === turnOf(turn.conversation, turn.request) || (turn.task && (conversation.startsWith("task:") || conversation.startsWith(`${turn.conversation}/`)))));

/** `text` as one line. Refused when it is empty or longer than `most`: never cut. */
export function line(text: string, what: string, most: number): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (one === "") throw new Refused(`${what} can't be empty.`);
  if (one.length > most) throw new Refused(`${what} can be ${most} characters at most. This one has ${one.length}.`);
  return one;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const versionsOf = (wall: Wall, idea: string): readonly Version[] => wall.versions.filter((one) => one.idea === idea);
export const standing = (versions: readonly Version[]): readonly Version[] => versions.filter((one) => !one.down);
export const isLate = (version: Version, now: number): boolean => version.state === "building" && now - version.since > PATIENCE;
/** How a version is named in a sentence. */
export const called = (version: Version): string => (version.title === "" ? `Version ${version.number}` : `${version.number}, ${version.title}`);

const find = (wall: Wall, id: string): Version => {
  const version = wall.versions.find((one) => one.id === id);
  if (version === undefined) throw new Refused("That version isn't on the wall any more.");
  return version;
};
const swap = (wall: Wall, next: Version): Wall => ({ ...wall, versions: wall.versions.map((one) => (one.id === next.id ? next : one)) });

function start(wall: Wall, edit: Extract<Edit, { do: "start" }>, now: number): Wall {
  const known = wall.ideas.find((one) => one.id === edit.idea.id);
  if (known === undefined && wall.ideas.length >= MOST.ideas) throw new Refused(`There is space for ${MOST.ideas} ideas. Delete one first.`);
  const here = versionsOf(wall, edit.idea.id);
  if (standing(here).length + edit.versions.length > MOST.versions) throw new Refused(`A wall holds ${MOST.versions} versions. Take one down first.`);
  const last = Math.max(0, ...here.map((one) => one.number));
  const added = edit.versions.map((one, at): Version => {
    if (wall.versions.some((other) => other.id === one.id)) throw new Refused("That version is already on the wall.");
    if (one.from.length > 2) throw new Refused("A mix is made from two versions.");
    if (new Set(one.from).size !== one.from.length) throw new Refused("A mix needs two different versions.");
    for (const id of one.from) {
      const parent = here.find((other) => other.id === id);
      if (parent === undefined || parent.down) throw new Refused("The version to start from isn't on this wall any more.");
      if (parent.state !== "ready") throw new Refused(`${called(parent)} isn't finished yet.`);
    }
    if (known !== undefined && one.from.length === 0) throw new Refused("This idea has its first versions. Start from one of them.");
    const ask = one.from.length === 0 ? "" : line(one.ask, "What to change", LONGEST.ask);
    return { id: one.id, idea: edit.idea.id, number: last + at + 1, by: one.by, ask, from: one.from, conversation: one.conversation, state: "building", title: "", note: "", why: "", since: now, picked: false, down: false };
  });
  const ideas = known === undefined ? [...wall.ideas, { id: edit.idea.id, text: capital(line(edit.idea.text, "The idea", LONGEST.idea)) }] : wall.ideas;
  return { ...wall, ideas, versions: [...wall.versions, ...added] };
}

function one(wall: Wall, edit: Edit, now: number): Wall {
  switch (edit.do) {
    case "start":
      return start(wall, edit, now);
    case "retry": {
      const version = find(wall, edit.id);
      if (version.state === "ready") throw new Refused("That version is finished.");
      if (version.state === "building" && !isLate(version, now)) throw new Refused("That version is still being built.");
      return swap(wall, { ...version, state: "building", why: "", since: now, conversation: edit.conversation });
    }
    case "claim": {
      const version = find(wall, edit.id);
      return mayBuild(version, edit.turn) ? swap(wall, { ...version, state: "building", why: "", since: version.state === "failed" ? now : version.since, conversation: turnOf(edit.turn.conversation, edit.turn.request) }) : wall;
    }
    case "land": {
      const version = find(wall, edit.id);
      if (version.by !== edit.by) throw new Refused(`Version ${version.number} is ${builderOf(version.by).name}'s to build.`);
      if (version.state === "ready") throw new Refused(`Version ${version.number} is already on the wall. A change is a new version.`);
      if (!mayBuild(version, edit.turn)) throw new Refused(ELSEWHERE);
      return swap(wall, { ...version, state: "ready", why: "", title: line(edit.title, "The title", LONGEST.title), note: line(edit.note, "The note", LONGEST.note) });
    }
    case "fail": {
      if (!wall.versions.some((other) => other.state === "building" && other.conversation === edit.conversation)) return wall;
      return { ...wall, versions: wall.versions.map((other) => (other.state === "building" && other.conversation === edit.conversation ? { ...other, state: "failed", why: edit.why.slice(0, LONGEST.why) } : other)) };
    }
    case "pick": {
      const version = find(wall, edit.id);
      if (edit.on && (version.state !== "ready" || version.down)) throw new Refused("Only a finished version on the wall can be picked.");
      return { ...wall, versions: wall.versions.map((other) => (other.idea !== version.idea ? other : { ...other, picked: other.id === version.id ? edit.on : edit.on ? false : other.picked })) };
    }
    case "down": {
      const version = find(wall, edit.id);
      if (!edit.on && standing(versionsOf(wall, version.idea)).length >= MOST.versions) throw new Refused(`A wall holds ${MOST.versions} versions. Take one down first.`);
      return swap(wall, { ...version, down: edit.on, picked: version.picked && !edit.on });
    }
    case "remove":
      return { ...wall, ideas: wall.ideas.filter((idea) => idea.id !== edit.idea), versions: wall.versions.filter((version) => version.idea !== edit.idea) };
  }
}

/** The wall after `edits`, all or none. */
export function apply(wall: Wall, edits: readonly Edit[], now: number): Wall {
  const next = edits.reduce((so, edit) => one(so, edit, now), wall);
  return next === wall ? wall : { ...next, rev: wall.rev + 1 };
}

export const COLUMNS = 3;
export interface Spot {
  readonly version: Version;
  readonly row: number;
  readonly column: number;
}
/**
 * Where each version of one idea hangs. First versions fill the top row. A version made from another
 * hangs below it, in its column when that is free, or else the nearest. One that was taken down keeps its place only
 * while something on the wall was made from it.
 */
export function place(versions: readonly Version[]): readonly Spot[] {
  const byId = new Map(versions.map((version) => [version.id, version]));
  const kept = new Set<string>();
  const keep = (id: string) => {
    if (kept.has(id)) return;
    kept.add(id);
    byId.get(id)?.from.forEach(keep);
  };
  for (const version of standing(versions)) keep(version.id);
  const spots = new Map<string, Spot>();
  const taken = new Set<string>();
  for (const version of versions) {
    if (!kept.has(version.id)) continue;
    const parents = version.from.map((id) => spots.get(id)).filter((spot) => spot !== undefined);
    // The nearest column to all it was made from; first versions go left to right.
    const far = (column: number) => parents.reduce((sum, spot) => sum + Math.abs(column - spot.column), 0);
    const order = [0, 1, 2].sort((a, b) => far(a) - far(b) || (a === parents[0]?.column ? -1 : b === parents[0]?.column ? 1 : a - b));
    let row = parents.length === 0 ? 0 : Math.max(...parents.map((spot) => spot.row)) + 1;
    let column = order.find((at) => !taken.has(`${row}:${at}`));
    while (column === undefined) {
      row += 1;
      column = order.find((at) => !taken.has(`${row}:${at}`));
    }
    taken.add(`${row}:${column}`);
    spots.set(version.id, { version, row, column });
  }
  return [...spots.values()];
}

/** The way from a first version to this one, oldest first, by first parents. */
export function lineage(versions: readonly Version[], id: string): readonly Version[] {
  const path: Version[] = [];
  for (let at = versions.find((one) => one.id === id); at !== undefined; at = versions.find((one) => one.id === at!.from[0])) path.unshift(at);
  return path;
}

/** What the sidebar row says, in a few words. */
export function headline(wall: Wall): string {
  const up = standing(wall.versions);
  const building = up.filter((one) => one.state === "building").length;
  if (building > 0) return `${building} being built`;
  const picked = [...up].reverse().find((one) => one.picked);
  if (picked !== undefined) return `Picked: ${picked.title}`;
  if (up.length > 0) return up.length === 1 ? "1 version" : `${up.length} versions`;
  return "Three takes on one idea";
}

/** Why the wall can't take this code, or nothing. What it does when it runs shows only in its frame. */
export function wrongWithCode(html: string): string | undefined {
  if (html.trim() === "") return "The code is empty.";
  if (html.length > LONGEST.code) return `The code can be ${LONGEST.code} characters at most. This has ${html.length}. Make it simpler.`;
  if (/<(iframe|frame|object|embed|portal|fencedframe)[\s>/]|srcdoc|shadowroot|attachShadow|createElement\(\s*["'`]i?frame/i.test(html)) return "A prototype can't hold another page. Remove the frame.";
  if (/\bdocument\.(write|writeln|open)\s*\(|Unsafe\s*\(/.test(html)) return "A prototype can't rewrite its document. Create elements, or set innerHTML.";
  if (/RTCPeerConnection|\bimport\s*\(|\bimportScripts\b|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/.test(html)) return "A prototype has no network. Put made-up data in the code.";
  if (/<(script|link|a|img|video|audio|source)\b[^>]*\b(src|href)\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /@import|url\(\s*["']?\s*(https?:)?\/\//i.test(html)) return "Nothing loads from the web in a prototype, and no link leaves it. Put it in the code: inline scripts and styles, SVG, emoji, system fonts.";
  if (/\blocation\.(href\s*=|assign|replace)/.test(html)) return "A prototype can't go to another page. Show and hide parts of this one.";
  if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(html)) return "A prototype can't store anything. Keep its state in variables.";
  if (new RegExp(`(?<![-\\w])(width|height)\\s*:\\s*(${STAGE.width}|${STAGE.height})px`).test(html)) return `The stage can be larger than ${STAGE.width} by ${STAGE.height}. Use 100% for its width and height, never ${STAGE.width}px or ${STAGE.height}px.`;
  return undefined;
}
