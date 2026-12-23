/** The plan as the screens hold it: the stored one with changes not yet answered on top, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, newId, useLive, useRun } from "./shared/page";
import { apply, type Edit, NO_PLAN, type Plan, Refused, running, TOO_LONG } from "./rules";
import { playSample, SAMPLE } from "./sample";

export interface Held {
  readonly plan: Plan;
  readonly problem: string | undefined;
  /** Take the fixes into the plan and play what they change. */
  readonly rerun: () => void;
  /** Play the steps nobody answered for once more. */
  readonly again: () => void;
  /** Say that what `step` waits for is done, or take that back. */
  readonly cover: (step: string, on: boolean) => void;
}
type Changed = { plan: Plan; refused?: string };

/** Draws once more when a run that never answered counts as dead: nothing else changes then. */
export function useGivenUp(plan: Plan) {
  const [, draw] = useState(0);
  useEffect(() => {
    const left = plan.since + TOO_LONG - Date.now();
    if (!running(plan, Date.now())) return;
    const timer = setTimeout(() => draw((now) => now + 1), left + 50);
    return () => clearTimeout(timer);
  }, [plan]);
}

/** The user's own plan. */
export function useStoredPlan() {
  const { value, failed, refresh } = useLive<Plan>("dry-run", "show");
  const run = useRun("dry-run");
  const [answered, setAnswered] = useState<Plan>();
  const [waiting, setWaiting] = useState<readonly Edit[]>([]);
  const [problem, setProblem] = useState<string>();

  // The newer of the last read and the last answer: a read that started before a change can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const plan = useMemo(
    () =>
      waiting.reduce((now, edit) => {
        // Already in what was read.
        if (edit.do === "start" && now.id === edit.id) return now;
        try {
          return apply(now, edit, Date.now());
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          return now;
        }
      }, base ?? NO_PLAN),
    [base, waiting],
  );
  // Every change goes out after the ones before it were answered, or an Undo could be stored before what it undoes.
  const saved = useRef<Promise<unknown>>(Promise.resolve());
  const shown = useRef(plan);
  shown.current = plan;

  // Steps are answered one by one: read more often while they are.
  const reading = running(plan, Date.now());
  useGivenUp(plan);
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(refresh, 700);
    return () => clearInterval(timer);
  }, [reading, refresh]);

  /** Do `action`, drawing `edit` at once when it is given. Resolves with whether it was taken. */
  const send = useCallback(
    async (action: string, input: Record<string, unknown>, edit: Edit, draw: boolean): Promise<boolean> => {
      try {
        apply(shown.current, edit, Date.now());
        setProblem(undefined);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
      if (draw) setWaiting((now) => [...now, edit]);
      try {
        const answer = saved.current.then(() => run<Changed>(action, input));
        // Only an edit is answered at once; the others take as long as the acting does.
        if (action === "edit") saved.current = answer.catch(() => {});
        // It is stored long before the last step is answered.
        if (!draw) setTimeout(refresh, 400);
        const done = await answer;
        setAnswered((now) => (now === undefined || done.plan.version >= now.version ? done.plan : now));
        if (done.refused !== undefined) setProblem(done.refused);
        return done.refused === undefined;
      } catch (error) {
        // It may have been stored and only the answer lost, so the next read decides.
        setProblem(`That wasn't confirmed. ${errorText(error)}`);
        refresh();
        return false;
      } finally {
        // What was drawn before it is in the answer too.
        if (draw) setWaiting((now) => now.slice(now.indexOf(edit) + 1));
      }
    },
    [run, refresh],
  );

  /** A second press while the first is on its way does nothing. */
  const sentAt = useRef(-1);
  const sendOnce = useCallback(
    async (action: string, input: Record<string, unknown>, edit: Edit) => {
      if (sentAt.current === shown.current.version) return;
      sentAt.current = shown.current.version;
      if (!(await send(action, input, edit, false))) sentAt.current = -1;
    },
    [send],
  );
  const start = useCallback(
    (text: string, model: string) => {
      const input = { id: newId("plan"), over: shown.current.id, text, model };
      return send("start", input, { do: "start", ...input, run: "here" }, true);
    },
    [send],
  );
  const rerun = useCallback(() => void sendOnce("rerun", { seen: shown.current.version }, { do: "rerun", run: "here", seen: shown.current.version }), [sendOnce]);
  const again = useCallback(() => void sendOnce("again", {}, { do: "again", run: "here" }), [sendOnce]);
  const cover = useCallback(
    (step: string, on: boolean) => {
      const edit = { do: "cover", step, on } as const;
      void send("edit", { edit }, edit, true);
    },
    [send],
  );
  const clear = useCallback(() => {
    const edit = { do: "clear", id: shown.current.id } as const;
    void send("edit", { edit }, edit, true);
  }, [send]);
  return { plan, loaded: base !== undefined, failed, refresh, problem, start, rerun, again, cover, clear };
}

/** A plan that lives in this page only. */
export function useSamplePlan(): Held {
  const [plan, setPlan] = useState(SAMPLE);
  return useMemo(
    () => ({
      plan,
      problem: undefined,
      rerun: () => setPlan((now) => playSample(apply(now, { do: "rerun", run: newId("sample"), seen: now.version }, now.since))),
      again: () => {},
      cover: (step, on) => setPlan((now) => apply(now, { do: "cover", step, on }, now.since)),
    }),
    [plan],
  );
}

/** The model the teammates answer on, and whether it can be reached. `undefined` until read. */
export function useModel(): { id: string; ready: boolean } | undefined {
  const { value } = useLive<{ model: string; models: { id: string; available: boolean }[] }>("lab-context", "context");
  return value === undefined ? undefined : { id: value.model, ready: value.models.find((one) => one.id === value.model)?.available !== false };
}

/** Where a half-written plan is kept in this browser, and whether the form is open over a plan on stage. */
export const DRAFT = "dry-run.draft";
export const WRITING = "dry-run.writing";
/** What is kept in this browser under `key`, or `first` when that is empty. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => {
    const kept = localStorage.getItem(key);
    return kept !== null && kept.trim() !== "" ? kept : first;
  });
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
