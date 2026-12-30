/** The stories as the screens read and change them. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, useLive, useRun } from "./shared/page";
import type { Edit, Newsroom } from "./rules";

/** The edits a screen makes. What a desk does with a story is its teammate's to do. */
export type ScreenEdit = Exclude<Edit, { do: "handOn" | "sendBack" }>;

export interface Stories {
  /** Undefined until the first read lands. */
  readonly newsroom: Newsroom | undefined;
  /** Set while the last read failed. `newsroom` keeps what was read before. */
  readonly failed: string | undefined;
  readonly refresh: () => void;
  /** Make `edit`. Answers why it was turned down, or undefined when it was made. */
  readonly edit: (edit: ScreenEdit) => Promise<string | undefined>;
}

const CHANGED = "the-newsroom:changed";

/** The user's stories, kept current, and the one way a screen changes them. */
export function useStories(): Stories {
  const { value, failed, refresh } = useLive<Newsroom>("the-newsroom", "show");
  const run = useRun("the-newsroom");
  const [answered, setAnswered] = useState<Newsroom>();
  // The sidebar row and the sheet read for themselves. A change by one is news to the other at once.
  useEffect(() => {
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, [refresh]);
  const edit = useCallback(
    async (one: ScreenEdit) => {
      try {
        const done = await run<{ newsroom: Newsroom; refused?: string }>("edit", { edit: one });
        setAnswered((last) => (last === undefined || done.newsroom.version > last.version ? done.newsroom : last));
        if (done.refused === undefined) window.dispatchEvent(new Event(CHANGED));
        return done.refused;
      } catch (error) {
        // It may have been stored and only the answer lost, so the next read decides.
        refresh();
        return `Teammates didn't confirm that. ${errorText(error)}`;
      }
    },
    [run, refresh],
  );
  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const newsroom = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  return useMemo(() => ({ newsroom, failed, refresh, edit }), [newsroom, failed, refresh, edit]);
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  // Written at once, not after the next draw: the screen that set it may be gone by then.
  const keep = useCallback(
    (next: string) => {
      localStorage.setItem(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, keep];
}

/** Runs an edit from a button, one at a time, and why it was turned down. The button isn't disabled meanwhile: that would take the keyboard off it. */
export function useAct(edit: Stories["edit"]) {
  const busy = useRef(false);
  const [problem, setProblem] = useState<string>();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const act = useCallback(
    async (one: ScreenEdit): Promise<boolean> => {
      if (busy.current) return false;
      busy.current = true;
      setProblem(undefined);
      const refused = await edit(one);
      busy.current = false;
      if (here.current) setProblem(refused);
      return refused === undefined;
    },
    [edit],
  );
  return { problem, act };
}
