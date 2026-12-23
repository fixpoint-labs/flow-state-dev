/** Games as the screens hold them: the stored one with changes not yet answered on top. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";
import { apply, type Edit, type Game, MAKER, NOTHING, Refused, type Summary, type Values, type Version } from "./rules";

const FLOW = "game-design";
export const useGames = () => useLive<{ games: readonly Summary[] }>(FLOW, "games");

interface Answer {
  readonly game: Game | null;
  readonly refused?: string;
}
/** Start a game, load the sample, or delete a game. Each says what went wrong, or gives the game's id. */
export function useShelf(refresh: () => void) {
  const client = usePageClient();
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
      const version = { id: newId("v"), conversation: newId("game") };
      const id = took(await run<Answer>("start", { id: newId("g"), idea, version }));
      try {
        await putToWork(client, run, id, version.id, version.conversation, "First version");
      } catch {
        // The game is there, and its version says what went wrong and offers another try.
        await run("edit", { game: id, edits: [{ do: "unreached", id: version.id, conversation: version.conversation }] });
      }
      return id;
    });
  const sample = () => act(async () => took(await run<Answer>("loadSample")));
  const remove = (game: string) =>
    act(async () => {
      await run("remove", { game });
      return game;
    });
  return { start, sample, remove, busy, problem };
}

/** Give Game Maker one version to build, in a conversation of its own. */
async function putToWork(client: Client, run: ReturnType<typeof useRun>, game: string, version: string, sessionId: string, title: string): Promise<void> {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
  const found = roster.find((one) => one.id === MAKER);
  if (found === undefined) throw new Error("Game Maker isn’t on your team any more.");
  await client.flow(found.flow).createSession({ sessionId, title: `Game: ${title}`.slice(0, 80), state: { workerId: MAKER } });
  await client.flow(found.flow).send("respond", { message: `Build version ${version} of game ${game}. Read it with readGameDesign first, then hand it in with buildGameDesign.` }, { sessionId });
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
  const client = usePageClient();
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
      // A round that ends by itself, or an error it hits, leaves the offer standing.
      if (edits.some((one) => one.do !== "play" && one.do !== "trouble")) setUndo(back);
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
          if (answer.game !== null) setAnswered((now) => (now === undefined || answer.game!.rev >= now.rev ? answer.game! : now));
          stored = answer.refused === undefined;
          if (!stored) setProblem(answer.refused);
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`Teammates didn’t confirm that change. You see what is saved. ${errorText(error)}`);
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

  const work = useCallback(
    async (version: string, conversation: string, title: string) => {
      try {
        await putToWork(client, run, id, version, conversation, title);
      } catch (error) {
        await send([{ do: "unreached", id: version, conversation }]);
        setProblem(`Game Maker didn’t get this. ${errorText(error)}`);
      }
    },
    [client, run, id, send],
  );
  const build = useCallback<Held["build"]>(
    (from, ask) => {
      const version = { id: newId("v"), conversation: newId("game") };
      settle();
      const stored = send([{ do: "build", ...version, from, ask }]);
      void stored.then((held) => (held ? work(version.id, version.conversation, ask || "Follow the document") : undefined));
      return stored;
    },
    [send, settle, work],
  );
  const retry = useCallback<Held["retry"]>(
    (version) => {
      const conversation = newId("game");
      void send([{ do: "retry", id: version.id, conversation }]).then((held) => (held ? work(version.id, conversation, version.ask || "Try again") : undefined));
    },
    [send, work],
  );

  const now = useMemo(() => (game === undefined || moving === undefined ? game : over(game, [{ edits: [{ do: "tune", ...moving }], at: game.at }])), [game, moving]);
  const dismiss = useCallback(() => (setProblem(undefined), setUndo(undefined)), []);
  const held = useMemo(() => (now === undefined ? undefined : { game: now, clock, edit, undo, tune, build, retry, problem, dismiss }), [now, clock, edit, undo, tune, build, retry, problem, dismiss]);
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
  const client = usePageClient();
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
/** Where the user is in this window, so a reload brings them back: which game is open where there are no pages, and which version of a game. */
export const place = {
  read: (key: string): string | undefined => sessionStorage.getItem(`game-design.${key}`) ?? undefined,
  keep: (key: string, value: string | undefined): void => (value === undefined ? sessionStorage.removeItem(`game-design.${key}`) : sessionStorage.setItem(`game-design.${key}`, value)),
};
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
