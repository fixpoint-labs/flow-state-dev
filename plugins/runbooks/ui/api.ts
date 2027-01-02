/** Runbooks and runs as the screens read and change them, and what keeps a run moving. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLive, useRun, useTeam, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { applyRun, CHECK_MS, CLAIM_MS, currentOf, needsYou, phaseOf, type Run, type Runbook, type RunEdit } from "./rules";
import { handedIn } from "./sample";
import { callOff, CLERK, type Inbox, nudge, waitsOf } from "./work";

const FLOW = "runbooks";
export interface Shelf {
  readonly runbooks: readonly Runbook[];
  /** Newest first, without their long texts. */
  readonly runs: readonly Run[];
}
export const useShelf = () => useLive<Shelf>(FLOW, "shelf");
export const useInbox = (on: boolean) => useLive<Inbox>("workforce-roster", "inbox", { done: true }, { enabled: on });

export type Answered<T> = T & { readonly refused?: string };
export interface Draft {
  readonly name: string;
  readonly about: string;
  readonly needs: readonly string[];
  readonly steps: readonly { readonly title: string; readonly how: string; readonly proof: string; readonly owner: string | null; readonly from: string }[];
}

/** A teammate a step can belong to. */
export interface Hand {
  readonly id: string;
  readonly name: string;
  readonly does: string;
}
/** Who the user can name for a step: anyone but Runbook Clerk, who keeps the runs, and the two that only build plugins. */
export function useHands(): readonly Hand[] | undefined {
  const team = useTeam();
  return useMemo(() => team?.filter((one) => one.id !== CLERK && one.flow !== "plugins").map((one) => ({ id: one.id, name: one.name ?? one.id, does: one.description ?? "" })), [team]);
}

/** Which runs wait for the user: by their own state, or because the teammate at work has a question. */
export function useYours(shelf: Shelf | undefined, now: number): (run: Run) => boolean {
  const taskOf = (run: Run) => (run.ended === null && phaseOf(run, currentOf(run), now) === "working" ? run.entries[currentOf(run)]!.attempts.at(-1)!.taskId : null);
  const { value: inbox } = useInbox(shelf?.runs.some((run) => taskOf(run) !== null) ?? false);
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
  const client = useClient();
  const send = useRun(FLOW);
  const { value, failed, answered: current, refresh } = useLive<{ run: Run | null }>(FLOW, "run", { id });
  const [answered, setAnswered] = useState<Run>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // "Not there" counts only from a read since this screen opened.
  const read = value?.run === null && !current ? undefined : value?.run;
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
      if (after !== undefined && currentOf(after) !== -1) nudge(client, id); // The server takes it from here.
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

/** The run waits for the server, which hasn't come back to it: it was stopped halfway, or the task's news was lost. */
function isLeft(run: Run, inbox: Inbox | undefined, now: number): boolean {
  const last = run.entries[currentOf(run)]?.attempts.at(-1);
  if (run.ended !== null || last === undefined || run.entries[currentOf(run)]!.mine !== null || last.trouble !== null) return false;
  if (last.taskId === null) return now - (last.claim === null ? last.at + 5_000 : last.claim.at + CLAIM_MS) > 0;
  if (last.result !== null) return last.result.how === "completed" && last.check === null && now - last.result.at > CHECK_MS;
  const status = inbox?.tasks.find((task) => task.id === last.taskId)?.status;
  return inbox !== undefined && now - last.at > 15_000 && (status === undefined || ["done", "failed", "cancelled"].includes(status));
}
/** Runs go on by themselves on the server. This only picks up one that was left halfway, by asking for it again. Asking twice changes nothing. */
export function usePickUp(shelf: Shelf | undefined, now: number): void {
  const client = useClient();
  const { value, answered } = useInbox(shelf?.runs.some((run) => run.ended === null && run.entries[currentOf(run)]!.attempts.at(-1)?.taskId != null) ?? false);
  const inbox = answered ? value : undefined; // An answer from before this screen opened may miss a task.
  const asked = useRef(new Map<string, number>());
  useEffect(() => {
    for (const run of shelf?.runs ?? []) {
      if (!isLeft(run, inbox, now) || now - (asked.current.get(run.id) ?? 0) < 30_000) continue;
      asked.current.set(run.id, now);
      nudge(client, run.id);
    }
  }, [shelf, inbox, now, client]);
}
