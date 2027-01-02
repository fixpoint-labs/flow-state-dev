/** What a brainstorm is, and every change that can be made to one. Pure, with no imports: the screens and the server both use it. */

export const MOST = {
  /** Those in the archive don't count. */
  brainstorms: 40,
  screens: 6,
  /** Pictures given in its conversation. The oldest make place for new ones. */
  given: 12,
  rounds: 20,
  ideas: 4,
  builds: 20,
  /** Far past what anyone types: only a pasted file gets there. */
  wish: 20_000,
  note: 20_000,
  title: 70,
  why: 280,
  change: 200,
  changes: 7,
  /** Page height, in CSS pixels, a picture shows. */
  height: 2_000,
  assets: 80,
  assetBytes: 600_000,
  /** One file of an idea, and one uploaded picture. */
  fileBytes: 6_000_000,
  /** Ideas in a set of working ones: each takes the agent longer. */
  working: 3,
  /** A working idea with its files inside, in characters. */
  page: 12_000_000,
} as const;

export type Size = "desktop" | "phone";
export const SIZES: Readonly<Record<Size, { readonly width: number; readonly height: number; readonly phone: boolean }>> = {
  desktop: { width: 1440, height: 900, phone: false },
  phone: { width: 390, height: 844, phone: true },
};

/** Something the user should hear in these words. Nothing was changed. */
export class Refused extends Error {}

/** A picture of the app as it is, or one the user gave. Or a screen that doesn't exist yet, which has none. */
export interface Screen {
  readonly id: string;
  readonly label: string;
  readonly at: number;
  readonly size: Size;
  readonly width: number;
  readonly height: number;
  /** The address it was taken at. `null` for an image the user gave. */
  readonly url: string | null;
  /** Its page was copied, so ideas are drawn on the real one. */
  readonly copied: boolean;
  /** It doesn't exist yet: the ideas are what it could be. */
  readonly fresh: boolean;
}
export type Effort = "small" | "medium" | "large";
export interface Idea {
  readonly id: string;
  /** The screen it changes. */
  readonly screen: string;
  readonly title: string;
  readonly why: string;
  readonly changes: readonly string[];
  readonly effort: Effort;
  readonly width: number;
  readonly height: number;
  /** Why there is no picture of it. */
  readonly noPicture: string | null;
  /** What went wrong in it when it ran, for a working one. */
  readonly broke: string | null;
}
/** One set of ideas: asked for, being drawn, then here. */
export interface Round {
  readonly n: number;
  readonly at: number;
  /** What the user asked for with it. */
  readonly note: string;
  /** The idea it goes on from. */
  readonly from: string | null;
  /** Its ideas are pages that work, to try and not only to look at. */
  readonly works: boolean;
  /** The screens there were, newest first in use. */
  readonly screens: readonly string[];
  /** Made by the server; the task that carries it is this round's. */
  readonly key: string;
  readonly coder: string | null;
  readonly task: Filed | null;
  readonly ideas: readonly Idea[];
  /** Why it brought nothing. */
  readonly failed: string | null;
  readonly endedAt: number | null;
}
/** Ideas handed over to be built in the project. */
export interface Build {
  readonly id: string;
  readonly at: number;
  readonly ideas: readonly string[];
  readonly note: string;
  readonly coder: string;
  /** Why it never became a task. */
  readonly failed: string | null;
}
export interface Filed {
  readonly sessionId: string;
  readonly taskId: string;
}
export interface Brainstorm {
  readonly id: string;
  readonly title: string;
  readonly wish: string;
  readonly by: "user" | "teammate";
  readonly at: number;
  /** Counts its changes, so the newer of two answers is known. */
  readonly rev: number;
  readonly screens: readonly Screen[];
  /** Pictures the user gave in the conversation: what they mean, not how the app looks now. */
  readonly given: readonly Screen[];
  /** Its own conversation with the designer, once there is one. */
  readonly chat: string | null;
  readonly rounds: readonly Round[];
  readonly builds: readonly Build[];
  /** Ideas the user ticked to build. */
  readonly chosen: readonly string[];
  /** How many of its sets the user has looked at. */
  readonly seen: number;
  /** Put away by the user: kept whole, out of the lists and the count of new ideas. */
  readonly archived: boolean;
  readonly sample: boolean;
}

/** A brainstorm as the list shows it. */
export interface Line {
  readonly id: string;
  readonly title: string;
  readonly at: number;
  readonly rev: number;
  readonly by: "user" | "teammate";
  /** The picture it is known by: a screen's, or its newest idea's when there is no screen yet. */
  readonly screen: string | null;
  readonly size: Size;
  readonly ideas: number;
  readonly rounds: number;
  readonly builds: number;
  /** A set is being drawn. */
  readonly drawing: boolean;
  /** A set came in that the user hasn't opened. */
  readonly unseen: boolean;
  /** Missing on a line from before there was an archive. */
  readonly archived?: boolean;
  readonly sample: boolean;
}
export const lineOf = (one: Brainstorm): Line => ({
  id: one.id,
  title: one.title,
  at: one.rounds.at(-1)?.at ?? one.at,
  rev: one.rev,
  by: one.by,
  screen: (one.screens.filter((screen) => !screen.fresh).at(-1) ?? ideasOf(one).filter((idea) => idea.noPicture === null).at(-1))?.id ?? null,
  size: one.screens.at(-1)?.size ?? "desktop",
  ideas: ideasOf(one).length,
  rounds: one.rounds.length,
  builds: one.builds.length,
  drawing: drawing(one) !== undefined,
  unseen: one.rounds.filter((round) => round.endedAt !== null).length > one.seen,
  archived: one.archived,
  sample: one.sample,
});

export const ideasOf = (one: Brainstorm): readonly Idea[] => one.rounds.flatMap((round) => round.ideas);
export const ideaOf = (one: Brainstorm, id: string): Idea | undefined => ideasOf(one).find((idea) => idea.id === id);
export const roundOf = (one: Brainstorm, idea: string): Round | undefined => one.rounds.find((round) => round.ideas.some((each) => each.id === idea));
/** Whether an idea can be tried. One that never came to rest has no picture, and isn't run in the user's window either. */
export const canTry = (one: Brainstorm, idea: Idea): boolean => idea.noPicture === null && roundOf(one, idea.id)!.works;
/** The set being drawn now. */
export const drawing = (one: Brainstorm): Round | undefined => one.rounds.find((round) => round.endedAt === null);

/** `text` on one line, cut at `most`. */
export function line(text: string, most: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  // After a whole word, unless the last one is most of it.
  return flat.length <= most ? flat : `${flat.slice(0, most - 1).replace(/(?<=.{20})\s\S*$/, "")}…`;
}

const LOCAL = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;
/**
 * The address to photograph: `localhost:3000` is one too. `localOnly` takes only this computer's own:
 * what a teammate names may come from something it read.
 */
export function addressOf(text: string, localOnly = false): string {
  const typed = text.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `${/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(typed) ? "http" : "https"}://${typed}`);
  } catch {
    throw new Refused("That isn't an address. Try something like localhost:3000.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Refused("Only http and https addresses can be opened.");
  if (url.username !== "" || url.password !== "") throw new Refused("Leave the name and password out of the address.");
  if (localOnly && !LOCAL.test(url.hostname)) throw new Refused("A teammate can only photograph an app running on this computer. The user can type any other address in UX Studio.");
  return url.href;
}

/** The brainstorm's name, until the user gives it one: what they asked for, else what it is of. */
export const titleFor = (wish: string, page: string, url: string | null): string => line(wish === "" ? page || (url === null ? "New ideas" : new URL(url).host) : wish.split("\n")[0]!, MOST.title);

export type Change =
  | { readonly do: "rename"; readonly title: string }
  | { readonly do: "choose"; readonly idea: string; readonly on: boolean }
  /** These and no others. */
  | { readonly do: "chosen"; readonly ideas: readonly string[] }
  | { readonly do: "seen"; readonly rounds: number }
  | { readonly do: "archive"; readonly on: boolean }
  | { readonly do: "screens"; readonly screens: readonly Screen[] }
  | { readonly do: "give"; readonly pictures: readonly Screen[] }
  /** These pictures from the conversation are screens of the app, to draw ideas for. */
  | { readonly do: "improve"; readonly pictures: readonly string[] }
  | { readonly do: "talk"; readonly session: string }
  | { readonly do: "ask"; readonly note: string; readonly from: string | null; readonly works: boolean; readonly key: string; readonly coder: string | null; readonly at: number }
  | { readonly do: "filed"; readonly key: string; readonly task: Filed }
  | { readonly do: "came"; readonly key: string; readonly ideas: readonly Idea[]; readonly failed: string | null; readonly at: number }
  | { readonly do: "build"; readonly build: Omit<Build, "failed"> }
  /** Asked for once more. `was` is when it was asked for before. */
  | { readonly do: "buildAgain"; readonly id: string; readonly was: number; readonly at: number }
  | { readonly do: "buildFailed"; readonly id: string; readonly was: number; readonly why: string };

/** `one` after `change`. Throws `Refused` when it can't be made now; `one` itself when it changes nothing. */
export function apply(one: Brainstorm, change: Change): Brainstorm {
  const next = made(one, change);
  return next === one ? one : { ...next, rev: one.rev + 1 };
}
function made(one: Brainstorm, change: Change): Brainstorm {
  const inRound = (key: string, to: (round: Round) => Round) => ({ ...one, rounds: one.rounds.map((round) => (round.key === key ? to(round) : round)) });
  switch (change.do) {
    case "rename": {
      const title = line(change.title, MOST.title);
      if (title === "") throw new Refused("Give it a name.");
      return title === one.title ? one : { ...one, title };
    }
    case "choose":
      if (ideaOf(one, change.idea) === undefined) throw new Refused("That idea is gone.");
      if (one.chosen.includes(change.idea) === change.on) return one;
      return { ...one, chosen: change.on ? [...one.chosen, change.idea] : one.chosen.filter((id) => id !== change.idea) };
    case "chosen":
      if (change.ideas.some((id) => ideaOf(one, id) === undefined)) throw new Refused("There is no such idea here.");
      return { ...one, chosen: [...new Set(change.ideas)] };
    case "seen":
      return change.rounds > one.seen ? { ...one, seen: Math.min(change.rounds, one.rounds.length) } : one;
    case "archive":
      if (one.sample) throw new Refused("This is the sample. Remove it instead.");
      return one.archived === change.on ? one : { ...one, archived: change.on };
    case "screens":
      if (one.screens.length + change.screens.length > MOST.screens) throw new Refused(`A brainstorm holds ${MOST.screens} pictures. Start another one for more.`);
      return { ...one, screens: [...one.screens, ...change.screens] };
    case "give":
      if (one.sample) throw new Refused("This is the sample. Start a brainstorm of your own to talk about it.");
      return { ...one, given: [...one.given, ...change.pictures].slice(-MOST.given) };
    case "improve": {
      const wanted = one.given.filter((picture) => change.pictures.includes(picture.id));
      return wanted.length === 0 ? one : { ...made(one, { do: "screens", screens: wanted }), given: one.given.filter((picture) => !wanted.includes(picture)) };
    }
    case "talk":
      if (one.sample) throw new Refused("This is the sample. Start a brainstorm of your own to talk about it.");
      // Two windows that open it together get one.
      return one.chat === null ? { ...one, chat: change.session } : one;
    case "ask": {
      if (one.sample) throw new Refused("This is the sample. Start a brainstorm of your own to get new ideas.");
      if (drawing(one) !== undefined) throw new Refused("A set is already being drawn.");
      if (one.rounds.length >= MOST.rounds) throw new Refused(`A brainstorm holds ${MOST.rounds} sets. Start another one to go on.`);
      if (one.screens.length === 0) throw new Refused("Add a picture of the app first.");
      const from = change.from === null ? undefined : ideaOf(one, change.from);
      if (change.from !== null && from === undefined) throw new Refused("That idea is gone.");
      const round: Round = { n: one.rounds.length + 1, at: change.at, note: change.note.trim().slice(0, MOST.note), from: change.from, works: change.works, screens: from === undefined ? current(one).map((screen) => screen.id) : [from.screen], key: change.key, coder: change.coder, task: null, ideas: [], failed: null, endedAt: null };
      return { ...one, rounds: [...one.rounds, round] };
    }
    case "filed":
      return inRound(change.key, (round) => (round.task === null ? { ...round, task: change.task } : round));
    case "came":
      // Heard once: its task's end reaches the server and an open window both.
      return drawing(one)?.key === change.key ? inRound(change.key, (round) => ({ ...round, ideas: change.ideas.slice(0, MOST.ideas), failed: change.failed, endedAt: change.at })) : one;
    case "build":
      if (one.sample) throw new Refused("This is the sample, so there is nothing to build.");
      if (one.builds.length >= MOST.builds) throw new Refused(`A brainstorm holds ${MOST.builds} builds. Start another one to go on.`);
      if (change.build.ideas.length === 0 || change.build.ideas.some((id) => ideaOf(one, id) === undefined)) throw new Refused("Choose an idea to build.");
      return { ...one, builds: [...one.builds, { ...change.build, note: change.build.note.trim().slice(0, MOST.note), failed: null }], chosen: one.chosen.filter((id) => !change.build.ideas.includes(id)) };
    case "buildAgain":
      // Two windows that ask again together ask once.
      if (!one.builds.some((build) => build.id === change.id && build.at === change.was)) throw new Refused("It is already being started again.");
      return { ...one, builds: one.builds.map((build) => (build.id === change.id ? { ...build, at: change.at, failed: null } : build)) };
    case "buildFailed":
      if (!one.builds.some((build) => build.id === change.id && build.at === change.was)) return one;
      return { ...one, builds: one.builds.map((build) => (build.id === change.id && build.at === change.was ? { ...build, failed: change.why } : build)) };
  }
}

/** The pictures a new set goes on from: the newest of each address, and every image the user gave. */
export function current(one: Brainstorm): readonly Screen[] {
  const newest = new Map<string, Screen>();
  for (const screen of one.screens) newest.set(screen.url === null ? screen.id : `${screen.size} ${screen.url}`, screen);
  return [...newest.values()];
}

/** What a coding agent said of its ideas, as far as it can be used. `file` is where that idea's page is. */
export interface Told {
  readonly file: string;
  readonly screen: string;
  readonly title: string;
  readonly why: string;
  readonly changes: readonly string[];
  readonly effort: Effort;
}
/** Read `ideas.json`. Anything may be in it. */
export function readTold(text: string, screens: readonly string[]): readonly Told[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(raw) ? raw : (raw as { ideas?: unknown } | null)?.ideas;
  if (!Array.isArray(list)) return [];
  const words = (value: unknown, most: number) => (typeof value === "string" ? line(value, most) : "");
  return list
    .flatMap((one: Record<string, unknown> | null): Told[] => {
      if (one === null || typeof one !== "object") return [];
      const title = words(one.title, MOST.title);
      const file = typeof one.file === "string" ? one.file : "";
      if (title === "" || !/^[\w-]+\.html$/.test(file)) return [];
      return [
        {
          file,
          title,
          screen: screens.includes(one.screen as string) ? (one.screen as string) : screens[0]!,
          why: words(one.why, MOST.why),
          changes: (Array.isArray(one.changes) ? one.changes : []).map((change) => words(change, MOST.change)).filter((change) => change !== "").slice(0, MOST.changes),
          effort: one.effort === "small" || one.effort === "large" ? one.effort : "medium",
        },
      ];
    })
    .slice(0, MOST.ideas);
}

/** Where a build's work goes: a branch on this computer, for the user to look at. Left out, a finished one opens a pull request by itself, one for every design tried. */
export const STAYS_HERE = { landOn: "local-branch" } as const;
/** Where a set is drawn: it changes no code, so it needs no worktree. Its pages and pictures are kept as resources once it ends. */
export const DRAWN_IN = { workIn: "temp-folder" } as const;

/** The goal of the task that draws a set. The key in it is how the server knows the task again. */
export const drawGoal = (folder: string, key: string): string =>
  `Draw a set of UI ideas for UX Studio. Read ${folder}/brief.md first and do exactly what it says. Change no file of the project and commit nothing. [ux-studio:${key}]`;
export const keyIn = (goal: string): string | undefined => /\[ux-studio:([\w-]{8,64})\]/.exec(goal)?.[1];

/** A name for the conversation about brainstorm `one`. All users' conversations share one list of names, so `secret` keeps anybody else from taking this one first. */
export const chatOf = (one: string, secret: string): string => `ux-studio-designer_${one}_${secret}`;
/** The brainstorm that conversation is about. */
export const aboutIn = (session: string): string | undefined => /^ux-studio-designer_([^_]+)_\w+$/.exec(session)?.[1];

/** What names a build in the message that asks for it, and in its task's goal: its brainstorm and itself. The page finds the task by the build's own id. */
export const buildKey = (one: string, build: string): string => `${one}_${build}`;
/** The message that asks for a build, in the user's name: only what they pressed and typed. The ideas' titles are a coding agent's words, so they aren't in it. */
export const buildMessage = (one: string, build: Pick<Build, "id" | "ideas" | "note">, coder: string): string =>
  [`Build ${build.ideas.length === 1 ? "the idea" : `the ${build.ideas.length} ideas`} I chose in UX Studio, with ${coder}. [ux-studio:${buildKey(one, build.id)}]`, ...(build.note === "" ? [] : [build.note])].join("\n\n");
export const buildGoal = (folder: string, one: string, build: string): string => `Build what the user chose in UX Studio. Read ${folder}/brief.md first and do what it says. [ux-studio:${buildKey(one, build)}]`;

const ABOUT = /^About idea (i[\w-]+), which is on my screen:(\n\n|$)/;
/** The words with the idea they are about, by its id: its title is a coding agent's words, and this goes out as the user's. */
export const aboutIdea = (text: string, idea: string | undefined): string => (idea === undefined ? text : `About idea ${idea}, which is on my screen:\n\n${text}`);
/** The idea named that way, and the words alone. */
export function readAbout(text: string): { readonly idea?: string; readonly words: string } {
  const found = ABOUT.exec(text);
  return found === null ? { words: text } : { idea: found[1]!, words: text.slice(found[0].length) };
}
