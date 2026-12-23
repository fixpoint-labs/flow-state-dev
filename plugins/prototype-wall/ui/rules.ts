/** The wall's rules: what may be started, changed or picked, and where each version hangs. Pure, and shared by the screen and the server. */

export type BuilderId = "essential" | "guided" | "detailed";
export interface Builder {
  readonly id: BuilderId;
  readonly name: string;
  readonly worker: string;
  /** Its approach, in a few words. */
  readonly taste: string;
}
const builder = (id: BuilderId, name: string, taste: string): Builder => ({ id, name, worker: `teammates.prototype-wall-${id}`, taste });
/** The three approaches, in the order their first versions hang. */
export const BUILDERS: readonly Builder[] = [builder("essential", "Essential", "The shortest way to done"), builder("guided", "Guided", "One step at a time"), builder("detailed", "Detailed", "Everything on one screen")];
export const builderOf = (id: BuilderId): Builder => BUILDERS.find((one) => one.id === id)!;

/** What a prototype is drawn for. The canvas in pixels; the screen scales it. */
export const STAGES = { desktop: { width: 960, height: 600 }, phone: { width: 360, height: 600 } } as const;
export type Size = keyof typeof STAGES;

/** What a screen is for. It doesn't change, so every version answers the same brief. */
export interface Idea {
  readonly id: string;
  /** The screen, in one line. */
  readonly text: string;
  /** What it must do, one line each. The user checks every version against these. */
  readonly needs: readonly string[];
  /** Anything else a builder should know: who uses it, the look to match. */
  readonly details: string;
  readonly size: Size;
  /** The builder who wrote it down from a conversation. Empty when the user typed it. */
  readonly writer: BuilderId | "";
}
/** Whether a version does what one of the brief's lines asks. Empty until the user says so; nobody else does. */
export type Mark = "yes" | "no" | "";
export interface Version {
  readonly id: string;
  readonly idea: string;
  /** Its number on its wall, from 1. Never used twice. */
  readonly number: number;
  readonly by: BuilderId;
  /** What was asked for. Empty for a first version: the idea says it. */
  readonly ask: string;
  /** The builder who worded `ask` from a conversation. Empty when the user typed it. */
  readonly writer: BuilderId | "";
  /** The error the version it was made from showed, in that prototype's words. For its builder only. */
  readonly error: string;
  /** The versions it was made from: none, one, or the two it mixes. */
  readonly from: readonly string[];
  /**
   * Where it is being built: one turn of a conversation (`turnOf`). Until its builder reads it, only
   * the conversation, or `task:` and its own id when no conversation has it yet.
   */
  readonly conversation: string;
  /** `trying`: built, and not yet loaded once out of sight (`Trial` in stage.tsx). It hangs on the wall after that. */
  readonly state: "building" | "trying" | "ready" | "failed";
  /** How often it was pinned. Its code changes only with this. */
  readonly take: number;
  /** The error it showed when it was tried, in its own words, while its builder repairs it. For the builder only. `STUCK` stays: such a version is never run again. */
  readonly broke: string;
  readonly title: string;
  /** What this one does differently, in the builder's words. */
  readonly note: string;
  /** Why it failed. */
  readonly why: string;
  /** When its build started, in milliseconds on the server's clock. */
  readonly since: number;
  /** The user's marks, in the order of the idea's `needs`. */
  readonly marks: readonly Mark[];
  readonly picked: boolean;
  /** Why the user picked it. */
  readonly reason: string;
  /** The teammate it was handed over to, by name. */
  readonly handed: string;
  readonly down: boolean;
}
export interface Wall {
  readonly ideas: readonly Idea[];
  readonly versions: readonly Version[];
  /** Goes up with every change, so the newer of two reads is known. */
  readonly rev: number;
}
export const NO_WALL: Wall = { ideas: [], versions: [], rev: 0 };

/** The most characters each text may have. Longer is refused, never cut. The code's limit is what a builder writes in one answer. */
export const LONGEST = { idea: 140, need: 100, details: 3000, reason: 280, ask: 1000, error: 120, title: 28, note: 90, why: 160, code: 14_000 } as const;
/** The most ideas on the wall, needs in a brief, versions of one idea, and versions side by side. */
export const MOST = { ideas: 12, needs: 6, versions: 12, compared: 3 } as const;
/** How often a version is pinned at most: as built, and repaired once when that broke as it loaded. */
export const TAKES = 2;
/** What broke in a version that never said it had loaded: it may never stop. Its frame can hold up every other prototype, and in some browsers the page. */
export const STUCK = "It never finished loading.";
const lasting = (broke: string) => (broke === STUCK ? STUCK : "");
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
  readonly writer: BuilderId | "";
  readonly error: string;
  readonly conversation: string;
}
export type Edit =
  | { readonly do: "start"; readonly idea: Idea; readonly versions: readonly Start[] }
  | { readonly do: "retry"; readonly id: string; readonly conversation: string }
  | { readonly do: "claim"; readonly id: string; readonly turn: Turn }
  | { readonly do: "land"; readonly id: string; readonly by: BuilderId; readonly turn: Turn; readonly title: string; readonly note: string }
  | { readonly do: "fail"; readonly conversation: string; readonly why: string }
  /** Take `take` was loaded once, and `broke` is the error it showed, or empty. `conversation` is for the repair, if it gets one. */
  | { readonly do: "tried"; readonly id: string; readonly take: number; readonly broke: string; readonly conversation: string }
  | { readonly do: "mark"; readonly id: string; readonly need: number; readonly as: Mark }
  /** Picking the picked one again changes the reason. */
  | { readonly do: "pick"; readonly id: string; readonly on: boolean; readonly reason: string }
  | { readonly do: "hand"; readonly id: string; readonly to: string }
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

/** What the user typed as a list, one line each, as a brief keeps it. */
export const needsFrom = (text: string): readonly string[] => text.split("\n").map((one) => one.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter((one) => one !== "");
export const met = (version: Version): number => version.marks.filter((one) => one === "yes").length;
/** The brief's lines the user marked as missing from this version. */
export const missing = (idea: Idea, version: Version): readonly string[] => idea.needs.filter((_need, at) => version.marks[at] === "no");

const find = (wall: Wall, id: string): Version => {
  const version = wall.versions.find((one) => one.id === id);
  if (version === undefined) throw new Refused("That version isn't on the wall any more.");
  return version;
};
const swap = (wall: Wall, next: Version): Wall => ({ ...wall, versions: wall.versions.map((one) => (one.id === next.id ? next : one)) });

function brief({ id, text, needs, details, size, writer }: Idea): Idea {
  if (needs.length > MOST.needs) throw new Refused(`A brief takes ${MOST.needs} things it must do. This one has ${needs.length}.`);
  if (details.trim().length > LONGEST.details) throw new Refused(`The details can be ${LONGEST.details} characters at most. These have ${details.trim().length}.`);
  return { id, text: capital(line(text, "The screen", LONGEST.idea)), needs: needs.map((one) => capital(line(one, `“${one.slice(0, 40)}…”`, LONGEST.need))), details: details.trim(), size, writer };
}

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
    return { id: one.id, idea: edit.idea.id, number: last + at + 1, by: one.by, ask, writer: one.writer, error: one.error.slice(0, LONGEST.error), from: one.from, conversation: one.conversation, state: "building", take: 0, broke: "", title: "", note: "", why: "", since: now, marks: (known ?? edit.idea).needs.map(() => ""), picked: false, reason: "", handed: "", down: false };
  });
  const ideas = known === undefined ? [...wall.ideas, brief(edit.idea)] : wall.ideas;
  return { ...wall, ideas, versions: [...wall.versions, ...added] };
}

function one(wall: Wall, edit: Edit, now: number): Wall {
  switch (edit.do) {
    case "start":
      return start(wall, edit, now);
    case "retry": {
      const version = find(wall, edit.id);
      if (version.state === "ready" || version.state === "trying") throw new Refused("That version is finished.");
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
      if (version.state === "ready" || version.state === "trying") throw new Refused(`Version ${version.number} is already on the wall. A change is a new version.`);
      if (!mayBuild(version, edit.turn)) throw new Refused(ELSEWHERE);
      return swap(wall, { ...version, state: "trying", take: version.take + 1, broke: "", why: "", title: line(edit.title, "The title", LONGEST.title), note: line(edit.note, "The note", LONGEST.note) });
    }
    case "tried": {
      // Two windows may try the same take. The first to say so decides.
      const version = wall.versions.find((other) => other.id === edit.id);
      if (version?.state !== "trying" || version.take !== edit.take) return wall;
      if (edit.broke === "" || version.take >= TAKES) return swap(wall, { ...version, state: "ready", broke: lasting(edit.broke) });
      return swap(wall, { ...version, state: "building", broke: edit.broke.slice(0, LONGEST.error), since: now, conversation: edit.conversation });
    }
    case "fail": {
      if (!wall.versions.some((other) => other.state === "building" && other.conversation === edit.conversation)) return wall;
      // A repair that failed leaves what was built before it, which shows its error itself.
      const failed = (version: Version): Version => (version.take > 0 ? { ...version, state: "ready", broke: lasting(version.broke) } : { ...version, state: "failed", why: edit.why.slice(0, LONGEST.why) });
      return { ...wall, versions: wall.versions.map((other) => (other.state === "building" && other.conversation === edit.conversation ? failed(other) : other)) };
    }
    case "pick": {
      const version = find(wall, edit.id);
      if (edit.on && (version.state !== "ready" || version.down)) throw new Refused("Only a finished version on the wall can be picked.");
      const reason = edit.reason.trim() === "" ? "" : line(edit.reason, "The reason", LONGEST.reason);
      return {
        ...wall,
        versions: wall.versions.map((other) => {
          if (other.id === version.id) return { ...other, picked: edit.on, reason };
          // Its reason and hand-over stay with it, for when the user changes back.
          return edit.on && other.idea === version.idea && other.picked ? { ...other, picked: false } : other;
        }),
      };
    }
    case "mark": {
      const version = find(wall, edit.id);
      if (version.state !== "ready" || edit.need >= version.marks.length) throw new Refused("There is nothing to check there.");
      return swap(wall, { ...version, marks: version.marks.map((mark, at) => (at === edit.need ? edit.as : mark)) });
    }
    case "hand": {
      const version = find(wall, edit.id);
      if (!version.picked) throw new Refused("Choose a version before you hand it over.");
      return swap(wall, { ...version, handed: edit.to });
    }
    case "down": {
      const version = find(wall, edit.id);
      if (!edit.on && standing(versionsOf(wall, version.idea)).length >= MOST.versions) throw new Refused(`A wall holds ${MOST.versions} versions. Take one down first.`);
      return swap(wall, { ...version, down: edit.on, ...(edit.on ? { picked: false } : {}) });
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
  // A version is tried on an open wall, so this one waits for the user.
  const trying = up.filter((one) => one.state === "trying").length;
  if (trying > 0) return `${trying} ready to check`;
  const picked = [...up].reverse().find((one) => one.picked);
  if (picked !== undefined) return `Chosen: ${picked.title}`;
  if (up.length > 0) return up.length === 1 ? "1 version" : `${up.length} versions`;
  return "Try a screen before it’s built";
}

const stateOf = (mark: Mark | undefined) => (mark === "yes" ? "[x]" : mark === "no" ? "[ ]" : "[?]");
/** The decision as text to keep or send: the brief, the choice and why, and what else was looked at. Markdown. */
export function decision(wall: Wall, idea: Idea): string {
  const ready = standing(versionsOf(wall, idea.id)).filter((one) => one.state === "ready");
  const chosen = ready.find((one) => one.picked);
  const named = (version: Version) => `${called(version)} (${builderOf(version.by).name})`;
  const count = (version: Version) => (idea.needs.length === 0 ? "" : ` Does ${met(version)} of ${idea.needs.length}${version.marks.includes("") ? ", not all checked" : ""}.`);
  return [
    `# ${idea.text}`,
    chosen === undefined ? "No version is chosen yet." : `**Chosen:** ${named(chosen)}. ${chosen.note}`,
    ...(chosen === undefined || chosen.reason === "" ? [] : [`**Why:** ${chosen.reason}`]),
    ...(idea.needs.length === 0 ? [] : [`## What it must do\n${idea.needs.map((need, at) => (chosen === undefined ? `- ${need}` : `- ${stateOf(chosen.marks[at])} ${need}`)).join("\n")}${chosen?.marks.includes("") ? "\n\n[?] is not checked yet." : ""}`]),
    ...(idea.details === "" ? [] : [`## Details\n${idea.details}`]),
    ...(idea.writer === "" ? [] : [`${builderOf(idea.writer).name} worded this brief from a conversation.`]),
    `## Versions looked at\n${ready.map((one) => `- ${named(one)}: ${one.note}${/[.!?]$/.test(one.note) ? "" : "."}${count(one)}${one.ask === "" ? "" : ` Asked for: ${one.ask}`}`).join("\n")}`,
  ].join("\n\n");
}

/** The builders who worded any of what `handOver` says, from a conversation. The user must confirm those words before they go as theirs. */
export const writersOf = (wall: Wall, idea: Idea, version: Version): readonly BuilderId[] =>
  BUILDERS.map((one) => one.id).filter((id) => idea.writer === id || lineage(versionsOf(wall, idea.id), version.id).some((one) => one.writer === id));

/**
 * A first draft of the message that hands `version` over, for the user to read and change before it
 * goes. A teammate takes it as the user's own words, so nothing a prototype holds is in it: no title,
 * no note, no code and no error. A brief a builder worded is the exception (`writersOf`).
 */
export function handOver(wall: Wall, idea: Idea, version: Version): string {
  const said = { yes: "", no: " (the prototype doesn't do this yet)", "": " (I haven't checked the prototype for this)" } as const;
  const by = builderOf(version.by);
  const asks = lineage(versionsOf(wall, idea.id), version.id).filter((one) => one.ask !== "");
  return [
    `Please build this ${idea.size} screen for real: ${idea.text}`,
    ...(idea.needs.length === 0 ? [] : [`It must do this:\n${idea.needs.map((need, at) => `- ${need}${said[version.marks[at] ?? ""]}`).join("\n")}`]),
    ...(idea.details === "" ? [] : [idea.details]),
    `I compared working prototypes on the Prototype Wall and chose version ${version.number}${version.reason === "" ? "." : `: ${version.reason}`}\nIts approach: ${by.taste.toLowerCase()}.`,
    ...(asks.length === 0 ? [] : [`What I asked to change on the way there:\n${asks.map((one) => `- ${one.ask}`).join("\n")}`]),
    `The prototype is a sketch with made-up data. To see how it works, ask me for its code, or ask ${by.name} about version ${version.id} if you work together. Tell me your plan first.`,
  ].join("\n\n");
}

/** Why the wall can't take this code, or nothing. What it does when it runs shows only in its frame. */
export function wrongWithCode(html: string, size: Size): string | undefined {
  if (html.trim() === "") return "The code is empty.";
  if (html.length > LONGEST.code) return `The code can be ${LONGEST.code} characters at most. This has ${html.length}. Make it simpler.`;
  if (/<(iframe|frame|object|embed|portal|fencedframe)[\s>/]|srcdoc|shadowroot|attachShadow|createElement\(\s*["'`]i?frame/i.test(html)) return "A prototype can't hold another page. Remove the frame.";
  if (/\bdocument\.(write|writeln|open)\s*\(|Unsafe\s*\(/.test(html)) return "A prototype can't rewrite its document. Create elements, or set innerHTML.";
  if (/RTCPeerConnection|\bimport\s*\(|\bimportScripts\b|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/.test(html)) return "A prototype has no network. Put made-up data in the code.";
  if (/<(script|link|a|img|video|audio|source)\b[^>]*\b(src|href)\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /@import|url\(\s*["']?\s*(https?:)?\/\//i.test(html)) return "Nothing loads from the web in a prototype, and no link leaves it. Put it in the code: inline scripts and styles, SVG, emoji, system fonts.";
  if (/\blocation\.(href\s*=|assign|replace)/.test(html)) return "A prototype can't go to another page. Show and hide parts of this one.";
  if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(html)) return "A prototype can't store anything. Keep its state in variables.";
  const { width, height } = STAGES[size];
  if (new RegExp(`(?<![-\\w])(width:\\s*${width}|height:\\s*${height})px`).test(html)) return `The stage can be larger than ${width} by ${height}. Use 100% for its width and height, never ${width}px or ${height}px.`;
  return undefined;
}

/** The wall's page in the main content area. Its address names a screen, or versions. */
export const PAGE = "prototype-wall";
/** Version ids in one address, as `a.b`. An id has no full stop. */
export const together = (ids: readonly string[]) => ids.join(".");
