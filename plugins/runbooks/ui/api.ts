/** Runbooks and runs as the screens read and change them, and what keeps a run moving. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyRun, currentOf, learned, needsYou, phaseOf, type Run, type Runbook, type RunEdit } from "./rules";
import { handedIn } from "./sample";
import { errorText, type Listed } from "./shared/calls";
import { newId, useLive, usePageClient, useRun, useTeam } from "./shared/page";
import { callOff, CLERK, fileStep, type Inbox, waitsOf } from "./work";

const FLOW = "runbooks";
export interface Shelf {
  readonly runbooks: readonly Runbook[];
  /** Newest first, without their long texts. */
  readonly runs: readonly Run[];
}
export const useShelf = () => useLive<Shelf>(FLOW, "shelf");
export const useInbox = (on: boolean) => useLive<Inbox>("workforce-roster", "inbox", { done: true }, on).value;

export type Answered<T> = T & { readonly refused?: string };
export interface Draft {
  readonly name: string;
  readonly about: string;
  readonly steps: readonly { readonly title: string; readonly how: string; readonly proof: string; readonly owner: string | null; readonly from: string }[];
}

/** A teammate a step can belong to. */
export interface Hand {
  readonly id: string;
  readonly name: string;
  readonly does: string;
}
/**
 * Who can take a step. Not Chief of Staff, who can set any other teammate going, nor a coder, whose work stops for a
 * review of its own, nor the two that only build plugins: earlier results reach a step's teammate.
 */
const NOT = new Set([CLERK, "teammates.chief-of-staff"]);
export function useHands(): readonly Hand[] | undefined {
  const team = useTeam();
  return useMemo(() => team?.filter((one: Listed) => !NOT.has(one.id) && one.flow !== "coder" && one.flow !== "plugins").map((one) => ({ id: one.id, name: one.name ?? one.id, does: one.description ?? "" })), [team]);
}

/** Which runs wait for the user: by their own state, or because the teammate at work has a question. */
export function useYours(shelf: Shelf | undefined, now: number): (run: Run) => boolean {
  const taskOf = (run: Run) => (run.ended === null && phaseOf(run, currentOf(run), now) === "working" ? run.entries[currentOf(run)]!.attempts.at(-1)!.taskId : null);
  const inbox = useInbox(shelf?.runs.some((run) => taskOf(run) !== null) ?? false);
  return (run) => needsYou(run, now) || waitsOf(inbox, taskOf(run)).length > 0;
}

/** The time, again every `everyMs`, for what is said about how long something took. */
export function useNow(everyMs = 15_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** `value`, kept in this browser under `key` until it is empty again. */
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

/** One run as a screen holds it. */
export interface Held {
  readonly run: Run;
  readonly busy: boolean;
  readonly problem: string | undefined;
  /** Nothing can be done to it: a past run of the sample. */
  readonly fixed?: boolean;
  /** Resolves with whether it was done. */
  readonly act: (edit: RunEdit) => Promise<boolean>;
}

/** A stored run, kept current. `run` is null when it isn't there. */
export function useRunOf(id: string): { readonly held: Held | null | undefined; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = usePageClient();
  const send = useRun(FLOW);
  const { value, failed, refresh } = useLive<{ run: Run | null }>(FLOW, "run", { id });
  const [answered, setAnswered] = useState<Run>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const read = value?.run;
  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const run = answered !== undefined && read !== null && (read === undefined || answered.version > read.version) ? answered : read;

  const act = async (edit: RunEdit): Promise<boolean> => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { run: after, refused } = await send<Answered<{ run?: Run }>>("edit", { id, edit });
      if (after !== undefined) setAnswered(after);
      if (refused !== undefined) {
        setProblem(refused);
        refresh();
        return false;
      }
      // The record is what counts. Calling the task off comes after it, so a lost connection can't leave the step half taken.
      // By the run as it was answered: another window may have moved it on since this one read it.
      if (after !== undefined && (edit.do === "stop" || edit.do === "takeOver" || edit.do === "reopen")) {
        const undone = after.entries.findIndex((one) => one.done === null);
        // With a step opened again, it is the one after it that was going.
        await callOff(client, after, edit.do === "reopen" ? undone + 1 : undone).catch((error: unknown) => setProblem(`Done here, but the teammate’s task may still be running. ${errorText(error)}`));
      }
      return true;
    } catch (error) {
      setProblem(`That may not have been saved. ${errorText(error)}`);
      refresh();
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { held: run == null ? run : { run, busy, problem, act }, failed, refresh };
}

/** A run that lives in this page only. */
export function useSampleRun(first: Run): Held {
  const [run, setRun] = useState(first);
  // Two edits can follow each other before the page is drawn again.
  const latest = useRef(run);
  latest.current = run;
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setRun((now) => handedIn(now, Date.now())), 1_500);
    return () => clearTimeout(timer);
  }, [run]);
  return {
    run,
    busy: false,
    problem,
    act: async (edit) => {
      try {
        setRun((latest.current = applyRun(latest.current, edit, Date.now())));
        setProblem(undefined);
        return true;
      } catch (error) {
        setProblem(errorText(error));
        return false;
      }
    },
  };
}

/** This window, among the user's others. */
const WINDOW = newId("window");
/**
 * Hands each step that is due to its teammate. The list beside the page runs it, so any open window keeps every run
 * moving. A step is reserved in the record first, so of two windows only one files it.
 */
export function useKeepMoving(shelf: Shelf | undefined, now: number): void {
  const client = usePageClient();
  const send = useRun(FLOW);
  const going = useRef(new Set<string>());
  useEffect(() => {
    for (const run of shelf?.runs ?? []) {
      const at = currentOf(run);
      if (at === -1 || phaseOf(run, at, now) !== "starting" || going.current.has(run.id)) continue;
      const { attempts } = run.entries[at]!;
      if (attempts.length === 0) continue;
      const turn = attempts.length;
      const edit = (one: RunEdit) => send<Answered<{ run?: Run }>>("edit", { id: run.id, edit: one });
      going.current.add(run.id);
      void (async () => {
        try {
          const { run: mine } = await edit({ do: "claim", at, turn, by: WINDOW, sessionId: newId("runbook") });
          const last = mine?.entries[at]?.attempts.at(-1);
          if (mine === undefined || currentOf(mine) !== at || mine.entries[at]!.attempts.length !== turn || last?.claim?.by !== WINDOW || last.taskId !== null) return;
          try {
            const lesson = learned(shelf!.runs.filter((one) => one.runbook === run.runbook && one.id !== run.id), run.steps[at]!.id).note;
            const taskId = await fileStep(client, mine, at, lesson);
            const { run: after } = await edit({ do: "filed", at, turn, taskId });
            // Stopped or taken over while it was being filed, or filed by another window that thought this one gone.
            const mineStill = after?.entries[at];
            if (after !== undefined && (currentOf(after) !== at || mineStill!.mine !== null || mineStill!.attempts[turn - 1]?.taskId !== taskId)) await callOff(client, mine, at, taskId);
          } catch (error) {
            await edit({ do: "trouble", at, turn, by: WINDOW, why: errorText(error) });
          }
        } catch (error) {
          // The record itself couldn't be reached, so there is nowhere on the page to say it. The next read tries again.
          console.warn("Runbooks couldn't hand a step over yet.", error);
        } finally {
          going.current.delete(run.id);
        }
      })();
    }
  }, [shelf, now, client, send]);
}
