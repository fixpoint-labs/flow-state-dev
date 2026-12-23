/** The group as the screen holds it: the stored one with changes not yet answered on top, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, newId, useLive, useRun } from "./shared/page";
import { PEOPLE } from "./people";
import { apply, type Edit, type Group, type Kind, NO_GROUP, Refused, stillAnswering } from "./rules";
import { sampleGroup, sampleReplies, sampleShow } from "./sample";

type Sent = Extract<Edit, { do: "clear" | "takeBack" | "settle" | "unsettle" | "model" }>;
export interface NewShow {
  readonly name: string;
  readonly date: string;
  readonly kind: Kind;
  readonly text: string;
}
/** The last change that can be taken back: what it did, and the edit that undoes it. */
export interface Undo {
  readonly said: string;
  readonly edit: Sent;
}
export interface Held {
  readonly group: Group;
  readonly problem: string | undefined;
  /** Put it in front of them. `undefined` when it can't be, with why in `problem`; else whether it was stored, once they've answered. */
  readonly showThem: (show: NewShow) => Promise<boolean> | undefined;
  readonly tryAgain: (show: string, who: string) => void;
  readonly edit: (edit: Sent, undo?: Undo) => void;
  /** Resolves with whether it was answered. */
  readonly talk: (show: string, who: string, message: string) => Promise<boolean>;
  readonly undo: Undo | undefined;
  readonly takeBack: () => void;
}

type Changed = { group: Group; refused?: string };

/** The user's own group. */
export function useStoredGroup() {
  const { value, failed, refresh } = useLive<Group>("focus-group", "show");
  const run = useRun("focus-group");
  const [answered, setAnswered] = useState<Group>();
  const [waiting, setWaiting] = useState<readonly Edit[]>([]);
  const [problem, setProblem] = useState<string>();
  const [undo, setUndo] = useState<Undo>();

  // The newer of the last read and the last answer: a read that started before a change can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const group = useMemo(
    () =>
      waiting.reduce((now, edit) => {
        // Already in what was read.
        if (edit.do === "show" && now.shows.some((show) => show.id === edit.show.id)) return now;
        try {
          return apply(now, edit, Date.now());
        } catch {
          return now;
        }
      }, base ?? NO_GROUP),
    [base, waiting],
  );
  const shown = useRef(group);
  shown.current = group;

  // Answers land one by one: read more often while they do.
  const reading = stillAnswering(group, Date.now());
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(refresh, 600);
    return () => clearInterval(timer);
  }, [reading, refresh]);

  /** Draw `edit` now if it can be done, and store it with `action`. */
  const send = useCallback(
    async (action: string, input: Record<string, unknown>, edit?: Edit): Promise<boolean> => {
      if (edit !== undefined) setWaiting((now) => (edit.do === "clear" ? [edit] : [...now, edit]));
      try {
        const done = await run<Changed>(action, input);
        setAnswered((now) => (now === undefined || done.group.version >= now.version ? done.group : now));
        if (done.refused !== undefined) setProblem(done.refused);
        return done.refused === undefined;
      } catch (error) {
        // It may have been stored and only the answer lost, so the next read decides.
        setProblem(`That wasn't confirmed. ${errorText(error)}`);
        refresh();
        return false;
      } finally {
        if (edit !== undefined) setWaiting((now) => now.filter((one) => one !== edit));
      }
    },
    [run, refresh],
  );
  /** Whether `edit` can be done to what is on screen; says why when it can't. */
  const allowed = useCallback((edit: Edit): boolean => {
    try {
      apply(shown.current, edit, Date.now());
      setProblem(undefined);
      return true;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      setProblem(error.message);
      return false;
    }
  }, []);

  const start = useCallback(
    (product: string, models: readonly string[]) => {
      setProblem(undefined);
      return send("start", { product, models });
    },
    [send],
  );
  const showThem = useCallback(
    (given: NewShow) => {
      const show = { ...given, id: newId("show") };
      const edit: Edit = { do: "show", show, run: "here" };
      if (!allowed(edit)) return undefined;
      setUndo(undefined);
      return send("showThem", { show }, edit);
    },
    [allowed, send],
  );
  const tryAgain = useCallback(
    (show: string, who: string) => {
      const edit: Edit = { do: "again", show, who, run: "here" };
      if (allowed(edit)) void send("tryAgain", { show, who }, edit);
    },
    [allowed, send],
  );
  const edit = useCallback(
    (one: Sent, back?: Undo) => {
      if (!allowed(one)) return;
      setUndo(back);
      void send("edit", { edit: one }, one).then((held) => {
        // What didn't hold has nothing to take back, and what it replaced can be tried again.
        if (!held) setUndo((now) => (now === back ? undo : now));
      });
    },
    [allowed, send, undo],
  );
  const talk = useCallback(
    (show: string, who: string, message: string) => {
      setProblem(undefined);
      return send("talk", { show, who, message });
    },
    [send],
  );
  const takeBack = useCallback(() => undo !== undefined && edit(undo.edit), [edit, undo]);
  return { group, loaded: base !== undefined, failed, refresh, problem, start, showThem, tryAgain, edit, talk, undo, takeBack };
}

/** A group that lives in this page only, one release before its best moment. `play` shows them that release. */
export function useSampleGroup() {
  const [group, setGroup] = useState(() => sampleGroup(Date.now()));
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const play = useCallback(() => {
    const now = Date.now();
    const show = sampleShow(now);
    setGroup((held) => apply(held, { do: "show", show, run: "sample" }, now));
    timers.current = PEOPLE.map(({ id }, i) => setTimeout(() => setGroup((held) => apply(held, { do: "answer", show: show.id, who: id, run: "sample", reply: sampleReplies(now)[id]! }, now)), 900 + i * 250));
  }, []);
  return { group, play };
}

export interface Model {
  readonly id: string;
  readonly available: boolean;
}
/** The models in Teammates' settings. `undefined` until read. */
export const useModels = () => useLive<{ models: readonly Model[] }>("lab-context", "context").value?.models;

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
