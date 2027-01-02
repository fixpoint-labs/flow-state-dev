/** Games as the screens hold them: the stored one with changes not yet answered on top. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, ClientHttpError, viewRef } from "@flow-state-dev/client";
import type { FileContent } from "@flow-state-dev/core/items";
import { errorText, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, type Edit, type Game, MAKER, NOTHING, Refused, type Summary, type Values, type Version } from "./rules";

const FLOW = "game-design";
/** The plugin's page, as Workstation names it. */
export const PAGE = "game-design";
export const useGames = () => useLive<{ games: readonly Summary[] }>(FLOW, "games");

interface Answer {
  readonly game: Game | null;
  readonly refused?: string;
}
/** Start a game, load the sample, or delete a game. Each says what went wrong, or gives the game's id. */
export function useShelf(refresh: () => void) {
  const client = useClient();
  const run = useRun(FLOW);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const act = useCallback(
    async (work: () => Promise<string | undefined>): Promise<string | undefined> => {
      setBusy(true);
      setProblem(undefined);
      try {
        return await work();
      } catch (error) {
        setProblem(errorText(error));
        return undefined;
      } finally {
        setBusy(false);
        refresh();
      }
    },
    [refresh],
  );
  const took = ({ game, refused }: Answer): string => {
    if (game === null) throw new Error(refused);
    return game.id;
  };
  const start = (idea: string) =>
    act(async () => {
      const version = { id: newId("v"), secret: newSecret() };
      const { game, refused } = await run<Answer>("start", { id: newId("g"), idea, version });
      if (game === null) throw new Error(refused);
      try {
        begun.set(game.id, await tell(client, game, idea, { fresh: true }));
      } catch {
        // The game is there, and its version says what went wrong and offers another try.
        await run("edit", { game: game.id, edits: [{ do: "unreached", id: version.id }] });
      }
      return game.id;
    });
  const sample = () => act(async () => took(await run<Answer>("loadSample")));
  const remove = (game: string) =>
    act(async () => {
      await run("remove", { game });
      return game;
    });
  return { start, sample, remove, busy, problem };
}

/** Replies that began before their game's page was open, for that page to show as they are written. */
export const begun = new Map<string, Response>();
const newSecret = () => newId("k").slice(2);

/** Say `text` to Game Maker in the game's own conversation, which is opened when it is `fresh` or the user has deleted it. Answers the reply as it comes. */
async function tell(client: Client, game: Pick<Game, "chat" | "title">, text: string, { fresh, files = [], onOpening }: { fresh: boolean; files?: readonly FileContent[]; onOpening?: (opening: boolean) => void }): Promise<Response> {
  const workforce = createWorkforceClient(client);
  const sessionId = game.chat!;
  const send = () => workforce.send(sessionId, text, { stream: true, attachments: files });
  const open = async () => {
    onOpening?.(true);
    try {
      const found = (await workforce.roster()).find((one) => one.id === MAKER);
      if (found === undefined) throw new Error("Game Maker isn’t on your team any more.");
      await client.flow(found.flow).createSession({ sessionId, title: game.title, state: { workerId: MAKER } }).catch((error: unknown) => {
        if (!(error instanceof ClientHttpError) || error.status !== 409) throw error; // 409: another window opened it.
      });
      return await send();
    } finally {
      onOpening?.(false);
    }
  };
  if (fresh) return open();
  return send().catch((error: unknown) => {
    if (!(error instanceof ClientHttpError) || error.status !== 404) throw error;
    return open();
  });
}

export interface Held {
  readonly game: Game;
  /** The server's clock, which says how long a build has run. */
  readonly clock: () => number;
  /** Draw `edits` now and store them. Resolves false when they didn't hold. */
  readonly edit: (edits: readonly Edit[], undo?: Undo) => Promise<boolean>;
  /** The last change that threw something away, to take back. Goes with the next edit. */
  readonly undo: Undo | undefined;
  /** Move numbers of a version. Drawn at once, stored when the hand rests. `null` puts one back. */
  readonly tune: (version: string, values: Readonly<Record<string, readonly number[] | null>>) => void;
  /** Have a version built from another. Resolves false when that wasn't stored. */
  readonly build: (from: string, ask: string) => Promise<boolean>;
  readonly retry: (version: Version) => void;
  /** Say something to Game Maker about the game, with this version open. Throws what went wrong. */
  readonly say: (version: string, text: string, files: readonly FileContent[]) => Promise<Response>;
  /** The reply to what the page itself said there last, as it is written. */
  readonly reply: Response | undefined;
  /** Have a reply shown that didn't come from that conversation's own box. */
  readonly show: (reply: Response) => void;
  /** The conversation has a name, but isn't there yet. */
  readonly opening: boolean;
  readonly problem: string | undefined;
  /** Put away what went wrong, or the offer to undo. */
  readonly dismiss: () => void;
}
/** What was thrown away, in words, and the edits that bring it back. */
export interface Undo {
  readonly words: string;
  readonly edits: readonly Edit[];
}
interface Entry {
  readonly edits: readonly Edit[];
  readonly at: number;
}
const over = (game: Game, waiting: readonly Entry[]): Game =>
  waiting.reduce((now, { edits, at }) => {
    try {
      return { ...apply(now, edits, at), rev: now.rev };
    } catch (error) {
      if (error instanceof Refused) return now;
      throw error;
    }
  }, game);
/** How long a slider rests before its value is stored, in milliseconds. */
const REST = 350;

/** One stored game. `gone` once it was deleted. */
export function useGame(id: string): { readonly held: Held | undefined; readonly gone: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = useClient();
  const run = useRun(FLOW);
  const { value, failed, refresh } = useLive<{ game: Game | null; now: number }>(FLOW, "game", { id });
  const [answered, setAnswered] = useState<Game>();
  const [waiting, setWaiting] = useState<readonly Entry[]>([]);
  const queue = useRef<readonly Entry[]>([]);
  const [problem, setProblem] = useState<string>();
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const skew = useRef(0);
  useEffect(() => {
    if (value !== undefined) skew.current = value.now - Date.now();
  }, [value]);
  const clock = useCallback(() => Date.now() + skew.current, []);

  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const read = value?.game ?? undefined;
  const base = answered !== undefined && (read === undefined || answered.rev > read.rev) ? answered : read;
  const game = useMemo(() => (base === undefined ? undefined : over(base, waiting)), [base, waiting]);
  const drawn = useRef(game);
  drawn.current = game;

  const [undo, setUndo] = useState<Undo>();
  const send = useCallback(
    (edits: readonly Edit[], back?: Undo): Promise<boolean> => {
      // A round that ends by itself, an error it hits, or a word to Game Maker leaves the offer standing.
      if (edits.some((one) => !["play", "trouble", "talk", "look"].includes(one.do))) setUndo(back);
      const at = clock();
      try {
        drawn.current = apply(drawn.current!, edits, at);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return Promise.resolve(false);
      }
      const entry: Entry = { edits, at };
      const wait = (next: readonly Entry[]) => setWaiting((queue.current = next));
      setProblem(undefined);
      wait([...queue.current, entry]);
      const done = line.current.then(async () => {
        let stored = false;
        try {
          const answer = await run<Answer>("edit", { game: id, edits });
          // What comes next in line may need it before the next draw.
          if (answer.game !== null) drawn.current = over(answer.game, queue.current.filter((one) => one !== entry));
          if (answer.game !== null) setAnswered((now) => (now === undefined || answer.game!.rev >= now.rev ? answer.game! : now));
          stored = answer.refused === undefined;
          if (!stored) setProblem(answer.refused);
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`Workstation didn’t confirm that change. You see what is saved. ${errorText(error)}`);
          refresh();
        }
        wait(queue.current.filter((one) => one !== entry));
        return stored;
      });
      line.current = done;
      return done;
    },
    [clock, run, refresh, id],
  );

  // A drag moves a number many times a second. It is drawn each time and stored once it rests.
  const [moving, setMoving] = useState<{ version: string; values: Record<string, readonly number[] | null> }>();
  const moved = useRef(moving);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const settle = useCallback(() => {
    clearTimeout(timer.current);
    const now = moved.current;
    if (now === undefined) return;
    moved.current = undefined;
    setMoving(undefined);
    void send([{ do: "tune", ...now }]);
  }, [send]);
  // Leaving the screen stores the number still being moved.
  useEffect(() => settle, [settle]);
  const tune = useCallback<Held["tune"]>(
    (version, values) => {
      if (moved.current !== undefined && moved.current.version !== version) settle();
      moved.current = { version, values: { ...moved.current?.values, ...values } };
      setMoving(moved.current);
      clearTimeout(timer.current);
      timer.current = setTimeout(settle, REST);
    },
    [settle],
  );
  const edit = useCallback<Held["edit"]>(
    (edits, back) => {
      settle();
      return send(edits, back);
    },
    [send, settle],
  );

  const [opening, setOpening] = useState(false);
  const [reply, setReply] = useState(() => begun.get(id));
  useEffect(() => void begun.delete(id), [id]);
  /** Store `edits`, then say `text` in the game's conversation, which gets its name with them when it has none. */
  const talk = useCallback(
    async (edits: readonly Edit[], text: string, files?: readonly FileContent[]): Promise<Response | undefined> => {
      const fresh = drawn.current!.chat === undefined;
      if (fresh) setOpening(true);
      try {
        const all: readonly Edit[] = [...(fresh ? [{ do: "talk", secret: newSecret() } as const] : []), ...edits];
        if (all.length > 0 && !(await send(all))) return undefined;
        return await tell(client, drawn.current!, text, { fresh, files, onOpening: setOpening });
      } finally {
        setOpening(false);
      }
    },
    [client, send],
  );
  /** The same, for a version the page opens by itself. Resolves false when that wasn't stored. */
  const order = useCallback(
    async (edit: Extract<Edit, { do: "build" | "retry" }>, words: string): Promise<boolean> => {
      settle();
      try {
        const answer = await talk([edit], words);
        if (answer !== undefined) setReply(answer);
        return answer !== undefined;
      } catch (error) {
        await send([{ do: "unreached", id: edit.id }]);
        setProblem(`Game Maker didn’t get this. ${errorText(error)}`);
        return true;
      }
    },
    [send, settle, talk],
  );
  const build = useCallback<Held["build"]>((from, ask) => order({ do: "build", id: newId("v"), from, ask }, ask || "Build the next version from the rules I changed."), [order]);
  const retry = useCallback<Held["retry"]>((version) => void order({ do: "retry", id: version.id }, `Try version ${version.number} again.`), [order]);
  const say = useCallback<Held["say"]>(
    async (version, text, files) => {
      settle();
      const answer = await talk(drawn.current!.open === version ? [] : [{ do: "look", version }], text, files);
      if (answer === undefined) throw new Error("It wasn’t sent. Try again.");
      return answer;
    },
    [settle, talk],
  );

  const now = useMemo(() => (game === undefined || moving === undefined ? game : over(game, [{ edits: [{ do: "tune", ...moving }], at: game.at }])), [game, moving]);
  const dismiss = useCallback(() => (setProblem(undefined), setUndo(undefined)), []);
  const held = useMemo(() => (now === undefined ? undefined : { game: now, clock, edit, undo, tune, build, retry, say, reply, show: setReply, opening, problem, dismiss }), [now, clock, edit, undo, tune, build, retry, say, reply, opening, problem, dismiss]);
  return { held, gone: value !== undefined && value.game === null, failed, refresh };
}

const fetched = new Map<string, string>();
export interface CodeRead {
  readonly code: string | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
}
/** One build's code. It never changes, so it is read once. */
export function useCode(id: string): CodeRead {
  const client = useClient();
  const [, setRead] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const key = `${client.userId}/${id}`;
  const known = fetched.get(key);
  useEffect(() => {
    if (known !== undefined || id === "") return;
    let gone = false;
    setFailed(false);
    client.view(viewRef(FLOW, "code"), { id } as never).then(
      ({ value }) => {
        const { code } = value as { code: string | null };
        if (code !== null) fetched.set(key, code);
        if (!gone) code === null ? setFailed(true) : setRead(key);
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [client, id, key, known, tries]);
  return { code: known, failed: known === undefined && failed, retry: () => setTries((now) => now + 1) };
}

/** The time on `clock`, once a second while `on`. */
export function useTick(clock: () => number, on: boolean): number {
  const [now, setNow] = useState(clock);
  useEffect(() => {
    if (!on) return;
    setNow(clock());
    const timer = setInterval(() => setNow(clock()), 1_000);
    return () => clearInterval(timer);
  }, [clock, on]);
  return now;
}

/** A half-written text, kept in this browser under `key` until it is sent. */
export function useDraft(key: string): [string, (value: string) => void] {
  const name = `game-design.${key}`;
  const [draft, setDraft] = useState(() => localStorage.getItem(name) ?? "");
  const keep = useCallback(
    (next: string) => {
      next === "" ? localStorage.removeItem(name) : localStorage.setItem(name, next);
      setDraft(next);
    },
    [name],
  );
  return [draft, keep];
}
export const own = (version: Version | undefined): Values => (version?.changes ?? NOTHING).values;

/** Hand the browser a file to save. */
export function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** A game's name as a file's. */
export const fileName = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "game";
