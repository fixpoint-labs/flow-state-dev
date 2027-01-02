/** The wall as the screens hold it: the stored one with changes not yet answered on top, or the sample, which only the page has. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { errorText, messageTeammate, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { forgive } from "./frame";
import { apply, type BuilderId, builderOf, called, type Edit, type Idea, NO_WALL, Refused, type Version, type Wall } from "./rules";

export interface Undo {
  readonly said: string;
  readonly edits: readonly Edit[];
}
/** What to build: who, what was asked, and from which versions. */
export interface Order {
  readonly by: BuilderId;
  readonly ask: string;
  readonly from: readonly string[];
  /** The error the version it starts from shows. */
  readonly error?: string;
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
  /** Say how the first loading of one take went: the error it showed, or nothing. Its builder repairs the first that broke. Rejects when Workstation doesn't answer. */
  readonly tried: (version: Pick<Version, "id" | "take">, broke: string) => Promise<void>;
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
  return useMemo(() => ({ wall, clock: () => 0, edit, build: () => undefined, retry: () => {}, tried: async () => {}, undo, takeBack: () => undo !== undefined && void edit(undo.edits), problem: undefined, sample: true }), [wall, undo, edit]);
}

/** The user's stored wall. Edits are sent one after the other, in the order they were made. */
export function useStoredWall(): Held & { readonly loaded: boolean; /** False while the wall is the one from before this screen opened. */ readonly current: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = useClient();
  const { value, failed, answered: current, refresh } = useLive<{ wall: Wall; now: number }>("prototype-wall", "show");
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

  const newer = useCallback((next: Wall) => setAnswered((now) => (now === undefined || next.rev >= now.rev ? next : now)), []);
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
          newer(answer.wall);
          held = answer.refused === undefined;
          if (!held) setProblem(answer.refused);
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`Workstation didn’t confirm that change. The wall shows what is saved. ${errorText(error)}`);
          refresh();
        }
        if (!held) setUndo((now) => (now === back ? undefined : now));
        wait(queue.current.filter((one) => one !== entry));
        return held;
      });
      line.current = done;
      return done;
    },
    [clock, run, refresh, newer],
  );

  const send = useCallback(
    async (job: Job) => {
      const { by, conversation, title, message } = job;
      try {
        await putToWork(client, builderOf(by).worker, conversation, title, message);
      } catch (error) {
        // A page that is being left aborts its requests, which says nothing about the builder. It never gets past this wait, so the next page still has the job.
        await new Promise((done) => setTimeout(done, 500));
        void edit([{ do: "fail", conversation, why: `${builderOf(by).name} didn’t get this. ${errorText(error)}` }]);
      }
      forget(job);
    },
    [client, edit],
  );

  const build = useCallback(
    (idea: Idea, orders: readonly Order[]) => {
      const versions = orders.map((order) => ({ by: order.by, ask: order.ask, from: order.from, error: order.error ?? "", writer: "" as const, id: newId("v"), conversation: newId("prototype") }));
      const before = shown.current;
      const jobs = versions.map((one): Job => ({ by: one.by, conversation: one.conversation, title: `Prototype: ${one.ask || idea.text}`, message: wordsFor(one.id) }));
      const stored = edit([{ do: "start", idea, versions }]);
      if (shown.current === before) return undefined;
      jobs.forEach(remember);
      void stored.then((held) => jobs.forEach((job) => (held ? void send(job) : forget(job))));
      return { ids: versions.map((one) => one.id), held: stored };
    },
    [edit, send],
  );
  const retry = useCallback(
    (version: Version) => {
      const conversation = newId("prototype");
      const about = version.ask || (shown.current.ideas.find((one) => one.id === version.idea)?.text ?? called(version));
      const job: Job = { by: version.by, conversation, title: `Prototype: ${about}`, message: wordsFor(version.id) };
      remember(job);
      void edit([{ do: "retry", id: version.id, conversation }]).then((held) => (held ? void send(job) : forget(job)));
    },
    [edit, send],
  );
  const repairs = useRef(new Map<string, string>());
  const tried = useCallback(
    async ({ id, take }: Pick<Version, "id" | "take">, broke: string) => {
      // The same when it is said again after a lost answer, so the repair it may have opened is found.
      const conversation = repairs.current.get(`${id}/${take}`) ?? newId("prototype");
      repairs.current.set(`${id}/${take}`, conversation);
      const { by, idea } = shown.current.versions.find((one) => one.id === id)!;
      const job: Job = { by, conversation, title: `Repair: ${shown.current.ideas.find((one) => one.id === idea)?.text ?? "prototype"}`, message: wordsFor(id) };
      if (broke !== "") remember(job);
      // Not through `edit`: the user didn't do this, so what they can undo stays.
      const { wall: now } = await run<{ wall: Wall }>("edit", { edits: [{ do: "tried", id, take, broke, conversation }] });
      // The wall remembers now what the mark did.
      forgive(id);
      newer(now);
      // Another window may have said it first, and then its builder has it.
      if (now.versions.some((one) => one.state === "building" && one.conversation === conversation)) void send(job);
      else forget(job);
    },
    [run, newer, send],
  );
  // A reload can fall between storing a version and telling its builder. The page that comes back tells it.
  useEffect(() => {
    if (read === undefined) return;
    for (const job of leftOver()) if (read.versions.some((one) => one.state === "building" && one.conversation === job.conversation)) void send(remember(job));
  }, [read, send]);
  const takeBack = useCallback(() => undo !== undefined && void edit(undo.edits), [edit, undo]);
  return { wall, clock, edit, build, retry, tried, undo, takeBack, problem, sample: false, loaded: base !== undefined, current, failed, refresh };
}

// Names the version only. What it is for may be a model's words, and the builder reads that with a tool, never as the user's message.
const wordsFor = (version: string) => `Build version ${version} for the prototype wall. Read it with readPrototype first, then pin it with pinPrototype.`;

/** One builder to put to work. */
interface Job {
  readonly by: BuilderId;
  readonly conversation: string;
  readonly title: string;
  readonly message: string;
}
/** The jobs not yet given out, kept through a reload of this tab. */
const JOBS = "prototype-wall.job.";
/** The ones this page is giving out itself. On the window, since each screen of a plugin may be a bundle of its own. */
const giving = ((globalThis as { prototypeWallJobs?: Set<string> }).prototypeWallJobs ??= new Set<string>());
const remember = (job: Job): Job => {
  giving.add(job.conversation);
  sessionStorage.setItem(JOBS + job.conversation, JSON.stringify(job));
  return job;
};
const forget = (job: Job): void => sessionStorage.removeItem(JOBS + job.conversation);
const leftOver = (): readonly Job[] =>
  Object.keys(sessionStorage)
    .filter((key) => key.startsWith(JOBS) && !giving.has(key.slice(JOBS.length)))
    .map((key) => JSON.parse(sessionStorage.getItem(key)!) as Job);

/** Give a builder one version to build, in a conversation of its own, so the code stays out of the one the user has with it. */
async function putToWork(client: Client, worker: string, sessionId: string, title: string, message: string): Promise<void> {
  const workforce = createWorkforceClient(client);
  const found = (await workforce.roster()).find((one) => one.id === worker);
  if (found === undefined) throw new Error("It isn’t on your team any more.");
  await client
    .flow(found.flow)
    .createSession({ sessionId, title: title.slice(0, 80), state: { workerId: worker } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: a page that was reloaded got this far.
    });
  await workforce.send(sessionId, message);
}

/** Put `message` to a teammate in the user's conversation with it. Throws when its turn fails at once, so "Sent" is never said of one that can't answer. */
export async function handTo(client: Client, worker: string, message: string): Promise<void> {
  const { flow, requestId } = await messageTeammate(client, worker, message);
  // A teammate that can't answer at all fails within moments. Later, its conversation says so.
  const early = await Promise.race([client.flow(flow).request(requestId).result({ pollMs: 200 }), new Promise<undefined>((done) => setTimeout(done, 1_500))]);
  if (early?.status === "failed") throw new Error(early.error?.message ?? "It couldn’t start.");
}

/** Opens a teammate's conversation. */
export const OpenTeammate = createContext<(worker: string) => void>(() => undefined);

/** Code the page already has, by version: the sample's. */
export const KnownCode = createContext<Readonly<Record<string, string>>>({});
const fetched = new Map<string, string>();
export interface CodeRead {
  readonly html: string | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
}
/** The code of one take of a version. That never changes, so it is read once. */
export function useCode(id: string, take: number): CodeRead {
  const key = `${id}/${take}`;
  const known = useContext(KnownCode)[id] ?? fetched.get(key);
  const client = useClient();
  const [html, setHtml] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (known !== undefined) return;
    let gone = false;
    client.view(viewRef("prototype-wall", "code"), { id } as never).then(
      ({ value }) => {
        const read = (value as { html: string | null }).html;
        if (read !== null) fetched.set(key, read);
        if (!gone) read === null ? setFailed(true) : setHtml(read);
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
    };
  }, [client, id, key, known, tries]);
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

/** Copy `text`. `said` is what the last try for these words came to: "no" over plain HTTP from another machine, or when the browser refused. */
export function useCopy(text: string): { readonly said: "yes" | "no" | undefined; readonly copy: () => Promise<void> } {
  const [last, setLast] = useState<{ said: "yes" | "no"; text: string }>();
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setLast({ said: "yes", text });
    } catch {
      setLast({ said: "no", text });
    }
  }, [text]);
  return { said: last?.text === text ? last.said : undefined, copy };
}

/** What is wrong with a running prototype: an error it hit, or words and controls that don't fit. */
export type Trouble = { readonly error: string } | { readonly cut: true };
/** What to show when `next` comes after `now`: an error matters more than what doesn't fit. */
export const worse = (now: Trouble | undefined, next: Trouble): Trouble => (now !== undefined && "error" in now && !("error" in next) ? now : next);
export const troubleIn = (trouble: Trouble): string => ("error" in trouble ? `It hit an error: “${trouble.error}”` : "Not everything fits, so it scrolls.");
/** What to ask for to put it right. The error's own words are the prototype's, so they reach the builder apart (`Version.error`), never as the user's. */
export const fixFor = (trouble: Trouble): string => ("error" in trouble ? "It shows an error. Fix it and keep the rest." : "Some words or buttons are cut off. Make everything fit and keep the rest.");
