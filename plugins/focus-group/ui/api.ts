/** What the screens do with the record: read it, change it at once, and store the change. */
import { useCallback, useMemo, useRef, useState } from "react";
import { errorText, useLive, useRun } from "./shared/page";
import { apply, type Desk, type Edit, EMPTY, Refused } from "./rules";
import { SAMPLE_NOTES, sampleChecked, sampleDesk, sampleReplies } from "./sample";

/** The changes the screen makes by itself. */
export type Own = Exclude<Edit, { do: "add" | "check" | "replies" }>;
/** What the last change did, and the change that takes it back, where there is one. */
export interface Undo {
  readonly says: string;
  readonly edit?: Own;
}
type Added = { readonly batch: string; readonly added: number; readonly joined: number; readonly dropped: number };
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** What was found in some feedback, in a sentence or two. */
function foundIn({ added, joined, dropped }: Added): string {
  const got = [added === 0 ? "" : many(added, "new request"), joined === 0 ? "" : `more on ${many(joined, "request")} you already had`].filter((one) => one !== "").join(", and ");
  return `${got === "" ? "Nothing new was found in that." : `Found ${got}.`}${dropped === 0 ? "" : ` Left out ${many(dropped, "item")} whose quote wasn’t in the text.`}`;
}
export type Work = "reading" | "checking" | "writing";

export interface Held {
  readonly desk: Desk;
  readonly sample: boolean;
  readonly problem: string | undefined;
  /** What a model is at, started from this window. */
  readonly work: Work | undefined;
  readonly edit: (edit: Own, undo?: Undo) => void;
  readonly undo: Undo | undefined;
  readonly takeBack: () => void;
  /** Whether it was read and stored. When not, `problem` says why. */
  readonly add: (text: string, who: string, date: string) => Promise<boolean>;
  /** The release's id, or `undefined` when it wasn't stored. */
  readonly check: (release: { name: string; date: string; draft: boolean; text: string }) => Promise<string | undefined>;
  readonly writeReplies: () => Promise<void>;
}

type Changed = { desk: Desk; refused?: string };

/** The user's own record. */
export function useDesk(): Held & { loaded: boolean; failed: string | undefined; refresh: () => void } {
  const { value, failed, refresh } = useLive<Desk>("focus-group", "desk");
  const run = useRun("focus-group");
  const [answered, setAnswered] = useState<Desk>();
  const [waiting, setWaiting] = useState<readonly Own[]>([]);
  const [problem, setProblem] = useState<string>();
  const [work, setWork] = useState<Work>();
  const [undo, setUndo] = useState<Undo>();

  // The newer of the last read and the last answer: a read that started before a change can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const desk = useMemo(
    () =>
      waiting.reduce((now, edit) => {
        try {
          return apply(now, edit);
        } catch {
          return now; // Another window got there first. The server refuses it too, and its words are shown.
        }
      }, base ?? EMPTY),
    [base, waiting],
  );
  const shown = useRef(desk);
  shown.current = desk;

  const send = useCallback(
    async <T extends Changed>(action: string, input: Record<string, unknown>): Promise<T | undefined> => {
      try {
        const done = await run<T>(action, input);
        setAnswered((now) => (now === undefined || done.desk.version >= now.version ? done.desk : now));
        if (done.refused === undefined) return done;
        setProblem(done.refused);
      } catch (error) {
        const why = errorText(error);
        // It may have been stored and only the answer lost, so the next read decides.
        setProblem(why.startsWith("Teammates isn't") ? `That wasn't confirmed. ${why}` : why);
        refresh();
      }
      return undefined;
    },
    [refresh, run],
  );
  const store = useCallback(
    async (edit: Own): Promise<boolean> => {
      try {
        apply(shown.current, edit);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
      setProblem(undefined);
      setWaiting((now) => [...now, edit]);
      const done = await send("edit", { edit });
      setWaiting((now) => now.filter((one) => one !== edit));
      return done !== undefined;
    },
    [send],
  );
  const edit = useCallback(
    (one: Own, back?: Undo) => {
      setUndo(back);
      void store(one).then((held) => {
        // What wasn't stored has nothing to take back.
        if (!held) setUndo((now) => (now === back ? undefined : now));
      });
    },
    [store],
  );
  const takeBack = useCallback(() => {
    if (undo?.edit === undefined) return;
    setUndo(undefined);
    // An Undo that wasn't stored is offered again, unless something newer can be taken back by then.
    void store(undo.edit).then((held) => {
      if (!held) setUndo((now) => now ?? undo);
    });
  }, [store, undo]);

  const during = useCallback(async <T,>(what: Work, does: () => Promise<T>): Promise<T> => {
    setProblem(undefined);
    setUndo(undefined);
    setWork(what);
    try {
      return await does();
    } finally {
      setWork(undefined);
    }
  }, []);
  const add = useCallback(
    (text: string, who: string, date: string) =>
      during("reading", async () => {
        const done = await send<Changed & Added>("add", { text, who, date });
        if (done === undefined) return false;
        setUndo({ says: foundIn(done), ...(done.added + done.joined === 0 ? {} : { edit: { do: "unadd", batch: done.batch } }) });
        return true;
      }),
    [during, send],
  );
  const check = useCallback((release: Parameters<Held["check"]>[0]) => during("checking", async () => (await send<Changed & { release: string }>("check", release))?.release), [during, send]);
  const writeReplies = useCallback(() => during("writing", async () => void (await send("replies", {}))), [during, send]);
  return { desk, sample: false, loaded: base !== undefined, failed, refresh, problem, work, edit, undo, takeBack, add, check, writeReplies };
}

/** A record that lives in this page only, just before a release that answers some of it. */
export function useSample(): Held {
  const [now] = useState(() => Date.now());
  const [desk, setDesk] = useState(() => sampleDesk(now));
  const [undo, setUndo] = useState<Undo>();
  const [problem, setProblem] = useState<string>();
  const edit = (one: Own, back?: Undo) => {
    try {
      setDesk(apply(desk, one));
      setProblem(undefined);
      setUndo(back);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      setProblem(error.message);
    }
  };
  return {
    desk,
    sample: true,
    problem,
    work: undefined,
    edit,
    undo,
    takeBack: () => undo?.edit !== undefined && edit(undo.edit),
    add: () => Promise.resolve(false),
    check: () => {
      const next = sampleChecked(desk, now);
      setDesk(next);
      return Promise.resolve(next.releases.at(-1)!.id);
    },
    writeReplies: () => {
      setDesk(apply(desk, { do: "replies", replies: sampleReplies(desk) }));
      return Promise.resolve();
    },
  };
}
export { SAMPLE_NOTES };

/** Whether a model can read feedback. `undefined` until read. */
export const useReady = () => useLive<boolean>("focus-group", "ready").value;

/** Text kept in this browser under `key`, so closing the sheet loses nothing half-written. */
export function useKept(key: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? "");
  const set = useCallback(
    (next: string) => {
      setValue(next);
      if (next === "") localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    },
    [key],
  );
  return [value, set];
}
