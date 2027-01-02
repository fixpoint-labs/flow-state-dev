/** The spec as the screens hold it: the stored one with edits not yet answered on top, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { apply, type Edit, judge, lost, NO_SPEC, NOTHING_SEEN, Refused, type Seen, type Spec, type Tasks, type Verdict } from "./rules";

/** The last change that can be taken back. */
export interface Undo {
  readonly said: string;
  readonly edits: readonly Edit[];
  /** The line that changed, and the lines that lost their proof with it. */
  readonly from: string | null;
  readonly lost: readonly string[];
  /** Goes up with each change, so the screen can show each once. */
  readonly n: number;
}
export interface Held {
  readonly spec: Spec;
  readonly seen: Seen;
  readonly tasks: Tasks;
  readonly verdicts: ReadonlyMap<string, Verdict>;
  /** Draw `edits` now and store them. False when the rules refuse them. */
  readonly edit: (edits: readonly Edit[], back?: { said: string; edits: readonly Edit[]; from?: string }) => boolean;
  /** Store `edits` without drawing them first, for what only the server can check. Resolves with the refusal, if any. */
  readonly send: (edits: readonly Edit[]) => Promise<string | undefined>;
  readonly undo: Undo | undefined;
  readonly takeBack: () => void;
  /** The change just taken back, until the next one. */
  readonly undone: Undo | undefined;
  /** Stop offering the way back. */
  readonly forget: () => void;
  readonly problem: string | undefined;
  /** The screen was opened again and still shows what it knew before. The spec and its tasks may have moved on, so no work starts from it yet. */
  readonly early: boolean;
}

type Commit = (edits: readonly Edit[], lost: () => void) => void;
const maker = (seen: Seen) => ({ by: "You", at: Date.now(), seen });

function useHeld(spec: Spec, seen: Seen, tasks: Tasks, commit: Commit, send: Held["send"], problem: string | undefined, setProblem: (said: string | undefined) => void): Omit<Held, "early"> {
  const [undo, setUndo] = useState<Undo>();
  const [undone, setUndone] = useState<Undo>();
  const offered = useRef(undo);
  offered.current = undo;
  const shown = useRef(spec);
  shown.current = spec;
  const turn = useRef(0);
  const edit = useCallback<Held["edit"]>(
    (edits, back) => {
      const before = shown.current;
      try {
        const after = apply(before, edits, maker(seen));
        shown.current = after;
        setProblem(undefined);
        const next = back === undefined ? undefined : { said: back.said, edits: back.edits, from: back.from ?? null, lost: lost(judge(before, seen), judge(after, seen)), n: (turn.current += 1) };
        // An edit that didn't hold has nothing to take back. A failed Undo (it has no way back itself) is offered again.
        const replaced = offered.current;
        commit(edits, () => {
          setUndo((now) => (now === next ? (back === undefined ? replaced : undefined) : now));
          setUndone(undefined);
        });
        setUndo(next);
        setUndone(undefined);
        return true;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
    },
    [commit, seen, setProblem],
  );
  const takeBack = useCallback(() => {
    if (undo !== undefined && edit(undo.edits)) setUndone(undo);
  }, [edit, undo]);
  const forget = useCallback(() => setUndo(undefined), []);
  const verdicts = useMemo(() => judge(spec, seen), [spec, seen]);
  return { spec, seen, tasks, verdicts, edit, send, undo, takeBack, undone, forget, problem };
}

/** A spec that lives in this page only. */
export function useSampleSpec(sample: { spec: Spec; seen: Seen; tasks: Tasks }): Held {
  const [spec, setSpec] = useState(sample.spec);
  const [problem, setProblem] = useState<string>();
  const commit = useCallback<Commit>((edits) => setSpec((now) => apply(now, edits, maker(sample.seen))), [sample]);
  const send = useCallback(async () => "This is the sample. Start your own spec to do that.", []);
  return { ...useHeld(spec, sample.seen, sample.tasks, commit, send, problem, setProblem), early: false };
}

type Shown = { readonly spec: Spec; readonly seen: Seen };
type Waiting = { readonly edits: readonly Edit[] };

/** `waiting` over `spec`, leaving out any edit the spec has since moved past. */
const over = (spec: Spec, seen: Seen, waiting: readonly Waiting[]): Spec =>
  waiting.reduce((now, { edits }) => {
    try {
      return apply(now, edits, maker(seen));
    } catch {
      return now;
    }
  }, spec);

const useTasks = () => {
  const { value, failed, answered, refresh } = useLive<{ tasks: ({ id: string } & NonNullable<Tasks[string]>)[] }>("workforce-roster", "inbox", { done: true });
  const tasks = useMemo((): Tasks => Object.fromEntries((value?.tasks ?? []).map((task) => [task.id, task])), [value]);
  return { tasks, known: value !== undefined || failed !== undefined, answered, refresh };
};

/** The spec and what the files say about it. Workstation tells the page when the spec changes, but not when a file does, so this looks again every `everyMs` while the window is in view. */
export function useShown(everyMs: number) {
  const read = useLive<Shown>("living-spec", "show");
  const { refresh } = read;
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState !== "hidden" && refresh(), everyMs);
    return () => clearInterval(timer);
  }, [refresh, everyMs]);
  return read;
}

/** The user's stored spec. Edits are sent one after the other, in the order they were made. */
export function useStoredSpec(): Held & { readonly loaded: boolean; readonly failed: string | undefined; readonly refresh: () => void; /** Read the tasks again until `ids` are among them, for a moment at most. */ readonly tasksSeen: (ids: readonly string[]) => Promise<void> } {
  const { value, failed, answered: looked, refresh } = useShown(2_000);
  const { tasks, known, answered: tasksRead, refresh: readTasks } = useTasks();
  const latest = useRef(tasks);
  latest.current = tasks;
  const tasksSeen = useCallback(
    async (ids: readonly string[]) => {
      for (let tries = 0; tries < 12 && ids.some((id) => latest.current[id] === undefined); tries += 1) {
        readTasks();
        await new Promise((done) => setTimeout(done, 250));
      }
    },
    [readTasks],
  );
  const run = useRun("living-spec");
  const [answered, setAnswered] = useState<Shown>();
  const [waiting, setWaiting] = useState<readonly Waiting[]>([]);
  const [problem, setProblem] = useState<string>();
  const line = useRef<Promise<unknown>>(Promise.resolve());

  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const base = answered !== undefined && (value === undefined || answered.spec.version > value.spec.version) ? answered : value;
  const seen = base?.seen ?? NOTHING_SEEN;
  const spec = useMemo(() => over(base?.spec ?? NO_SPEC, seen, waiting), [base, seen, waiting]);

  const store = useCallback(
    (edits: readonly Edit[]): Promise<string | undefined> => {
      const sent = line.current.then(async () => {
        try {
          const { refused, ...done } = await run<Shown & { refused?: string }>("edit", { edits });
          setAnswered(done);
          return refused;
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          refresh();
          return `Workstation didn’t confirm that change. The spec shows what is saved. ${errorText(error)}`;
        }
      });
      line.current = sent;
      return sent;
    },
    [run, refresh],
  );
  const commit = useCallback<Commit>(
    (edits, gone) => {
      const entry = { edits };
      setWaiting((now) => [...now, entry]);
      void store(edits).then((refused) => {
        if (refused !== undefined) {
          // Words that were typed aren't lost with it.
          const typed = edits.length === 1 && edits[0]!.do === "reword" ? ` You typed: “${edits[0]!.text}”` : "";
          setProblem(`${refused}${typed}`);
          gone();
        }
        setWaiting((now) => now.filter((one) => one !== entry));
      });
    },
    [store],
  );
  const held = useHeld(spec, seen, tasks, commit, store, problem, setProblem);
  return { ...held, loaded: base !== undefined && known, early: !looked || !tasksRead, failed, refresh, tasksSeen };
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
