/** The wall as the screens hold it: the stored one with changes not yet answered on top, or the sample, which only the page has. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";
import { apply, type BuilderId, builderOf, called, type Edit, type Idea, LONGEST, NO_WALL, Refused, type Version, type Wall } from "./rules";

export interface Undo {
  readonly said: string;
  readonly edits: readonly Edit[];
}
/** What to build: who, what was asked, and from which versions. */
export interface Order {
  readonly by: BuilderId;
  readonly ask: string;
  readonly from: readonly string[];
}
export interface Held {
  readonly wall: Wall;
  /** The server's clock, which says how long a build has run. */
  readonly clock: () => number;
  /** Draw `edits` now and store them. Resolves false when they didn't hold. */
  readonly edit: (edits: readonly Edit[], undo?: Undo) => Promise<boolean>;
  /** Hang empty versions and put each builder to work. The new versions' ids and whether they were stored, or nothing when it was refused at once. */
  readonly build: (idea: Idea, orders: readonly Order[]) => { readonly ids: readonly string[]; readonly held: Promise<boolean> } | undefined;
  readonly retry: (version: Version) => void;
  readonly undo: Undo | undefined;
  readonly takeBack: () => void;
  readonly problem: string | undefined;
  readonly sample: boolean;
}

/** Edits a screen makes keep what follows them, except these. */
const over = (wall: Wall, waiting: readonly Entry[]): Wall =>
  waiting.reduce((now, { edits, at }) => {
    try {
      return { ...apply(now, edits, at), rev: now.rev };
    } catch (error) {
      if (error instanceof Refused) return now;
      throw error;
    }
  }, wall);
interface Entry {
  readonly edits: readonly Edit[];
  readonly at: number;
}

/** A wall that lives in this page only. Its versions can be compared, picked and taken down, not changed. */
export function useSampleWall(first: Wall): Held {
  const [wall, setWall] = useState(first);
  const [undo, setUndo] = useState<Undo>();
  const edit = useCallback(async (edits: readonly Edit[], back?: Undo) => {
    setWall((now) => apply(now, edits, 0));
    setUndo(back);
    return true;
  }, []);
  return useMemo(() => ({ wall, clock: () => 0, edit, build: () => undefined, retry: () => {}, undo, takeBack: () => undo !== undefined && void edit(undo.edits), problem: undefined, sample: true }), [wall, undo, edit]);
}

/** The user's stored wall. Edits are sent one after the other, in the order they were made. */
export function useStoredWall(): Held & { readonly loaded: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = usePageClient();
  const { value, failed, refresh } = useLive<{ wall: Wall; now: number }>("prototype-wall", "show");
  const run = useRun("prototype-wall");
  const [answered, setAnswered] = useState<Wall>();
  const [waiting, setWaiting] = useState<readonly Entry[]>([]);
  const queue = useRef<readonly Entry[]>([]);
  const [problem, setProblem] = useState<string>();
  const [undo, setUndo] = useState<Undo>();
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const skew = useRef(0);
  // Taken when a read lands: later, the time since would count as a difference between the clocks.
  useEffect(() => {
    if (value !== undefined) skew.current = value.now - Date.now();
  }, [value]);
  const clock = useCallback(() => Date.now() + skew.current, []);

  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const read = value?.wall;
  const base = answered !== undefined && (read === undefined || answered.rev > read.rev) ? answered : read;
  const wall = useMemo(() => over(base ?? NO_WALL, waiting), [base, waiting]);
  const shown = useRef(wall);
  shown.current = wall;

  const edit = useCallback(
    (edits: readonly Edit[], back?: Undo): Promise<boolean> => {
      const at = clock();
      try {
        shown.current = apply(shown.current, edits, at);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return Promise.resolve(false);
      }
      const entry: Entry = { edits, at };
      const wait = (next: readonly Entry[]) => setWaiting((queue.current = next));
      setProblem(undefined);
      setUndo(back);
      wait([...queue.current, entry]);
      const done = line.current.then(async () => {
        let held = false;
        try {
          const answer = await run<{ wall: Wall; refused?: string }>("edit", { edits });
          setAnswered((now) => (now === undefined || answer.wall.rev >= now.rev ? answer.wall : now));
          held = answer.refused === undefined;
          if (!held) setProblem(answer.refused);
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`Teammates didn’t confirm that change. The wall shows what is saved. ${errorText(error)}`);
          refresh();
        }
        if (!held) setUndo((now) => (now === back ? undefined : now));
        wait(queue.current.filter((one) => one !== entry));
        return held;
      });
      line.current = done;
      return done;
    },
    [clock, run, refresh],
  );

  const send = useCallback(
    async (by: BuilderId, conversation: string, title: string, message: string) => {
      try {
        await putToWork(client, builderOf(by).worker, conversation, title, message);
      } catch (error) {
        void edit([{ do: "fail", conversation, why: `${builderOf(by).name} didn’t get this. ${errorText(error)}` }]);
      }
    },
    [client, edit],
  );

  const build = useCallback(
    (idea: Idea, orders: readonly Order[]) => {
      const versions = orders.map((order) => ({ ...order, id: newId("v"), conversation: newId("prototype") }));
      const before = shown.current;
      const stored = edit([{ do: "start", idea, versions }]);
      if (shown.current === before) return undefined;
      void stored.then((held) => {
        if (held) for (const one of versions) void send(one.by, one.conversation, `Prototype: ${one.ask || idea.text}`, wordsFor(one.id));
      });
      return { ids: versions.map((one) => one.id), held: stored };
    },
    [edit, send],
  );
  const retry = useCallback(
    (version: Version) => {
      const conversation = newId("prototype");
      const about = version.ask || (shown.current.ideas.find((one) => one.id === version.idea)?.text ?? called(version));
      void edit([{ do: "retry", id: version.id, conversation }]).then((held) => (held ? send(version.by, conversation, `Prototype: ${about}`, wordsFor(version.id)) : undefined));
    },
    [edit, send],
  );
  const takeBack = useCallback(() => undo !== undefined && void edit(undo.edits), [edit, undo]);
  return { wall, clock, edit, build, retry, undo, takeBack, problem, sample: false, loaded: base !== undefined, failed, refresh };
}

// Names the version only. What it is for may be a model's words, and the builder reads that with a tool, never as the user's message.
const wordsFor = (version: string) => `Build version ${version} for the prototype wall. Read it with readPrototype first, then pin it with pinPrototype.`;

/** Give a builder one version to build, in a conversation of its own, so the code stays out of the one the user has with it. */
async function putToWork(client: Client, worker: string, sessionId: string, title: string, message: string): Promise<void> {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
  const found = roster.find((one) => one.id === worker);
  if (found === undefined) throw new Error("It isn’t on your team any more.");
  await client.flow(found.flow).createSession({ sessionId, title: title.slice(0, 80), state: { workerId: worker } });
  await client.flow(found.flow).send("respond", { message }, { sessionId });
}

/** Code the page already has, by version: the sample's. */
export const KnownCode = createContext<Readonly<Record<string, string>>>({});
const fetched = new Map<string, string>();
export interface CodeRead {
  readonly html: string | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
}
/** A finished version's code. It never changes, so it is read once. */
export function useCode(id: string): CodeRead {
  const known = useContext(KnownCode)[id] ?? fetched.get(id);
  const client = usePageClient();
  const [html, setHtml] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (known !== undefined) return;
    let gone = false;
    client.view(viewRef("prototype-wall", "code"), { id } as never).then(
      ({ value }) => {
        const read = (value as { html: string | null }).html;
        if (read !== null) fetched.set(id, read);
        if (!gone) read === null ? setFailed(true) : setHtml(read);
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [client, id, known, tries]);
  return {
    html: known ?? html,
    failed,
    retry: () => {
      setFailed(false);
      setTries((now) => now + 1);
    },
  };
}

/** `value`, kept in this browser under `key`. Set after the component is gone, it is still kept. */
export function useKept(key: string, first = ""): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  const keep = useCallback(
    (next: string) => {
      localStorage.setItem(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, keep];
}

/** Take `version` down, and how to undo that. */
export const takeDown = (held: Held, version: Version): void =>
  void held.edit([{ do: "down", id: version.id, on: true }], { said: `Took down ${called(version)}.`, edits: [{ do: "down", id: version.id, on: false }, ...(version.picked ? [{ do: "pick" as const, id: version.id, on: true, reason: version.reason }] : [])] });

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

/** Copy text. `said` is what the last try came to: "no" over plain HTTP from another machine, or when the browser refused. */
export function useCopy(): { readonly said: "yes" | "no" | undefined; readonly copy: (text: string) => Promise<void> } {
  const [said, setSaid] = useState<"yes" | "no">();
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("yes");
    } catch {
      setSaid("no");
    }
  }, []);
  return { said, copy };
}

/** What is wrong with a running prototype: an error it hit, or words and controls that don't fit. */
export type Trouble = { readonly error: string } | { readonly cut: true };
export const troubleIn = (trouble: Trouble): string => ("error" in trouble ? "It hit an error." : "Something is cut off.");
/** What to ask for to put it right. */
export const fixFor = (trouble: Trouble): string => ("error" in trouble ? `It shows an error: “${trouble.error}”. Fix it and keep the rest.` : "Some words or buttons are cut off. Make everything fit and keep the rest.").slice(0, LONGEST.ask);
