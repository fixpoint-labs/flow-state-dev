/** The plan as the screens hold it: the stored one with changes not yet answered on top, or the example, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, newId, useLive, useRun } from "./shared/page";
import { apply, type Edit, NO_PLAN, type Plan, Refused, running, type State, TOO_LONG } from "./rules";
import { EXAMPLE } from "./example";

export interface Held {
  readonly plan: Plan;
  readonly problem: string | undefined;
  /** What to do about a gap; `open` takes that back. */
  readonly settle: (gap: string, as: State) => void;
  /** Say who does a step. */
  readonly own: (plan: string, step: string, who: string) => void;
}
type Changed = { plan: Plan; refused?: string };

/** Draws once more when a run that never answered counts as dead: nothing else changes then. */
export function useGivenUp(plan: Plan) {
  const [, draw] = useState(0);
  useEffect(() => {
    if (!running(plan, Date.now())) return;
    const timer = setTimeout(() => draw((now) => now + 1), plan.since + TOO_LONG - Date.now() + 50);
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

  // The steps are there seconds before the check is: read more often until both are.
  const busy = running(plan, Date.now());
  useGivenUp(plan);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(refresh, 700);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  /** Do `action`, drawing `edit` until it is answered. Resolves with whether it was taken. */
  const send = useCallback(
    async (action: string, input: Record<string, unknown>, edit: Edit): Promise<boolean> => {
      try {
        apply(shown.current, edit, Date.now());
        setProblem(undefined);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
      setWaiting((now) => [...now, edit]);
      try {
        const answer = saved.current.then(() => run<Changed>(action, input));
        saved.current = answer.catch(() => {});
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
        setWaiting((now) => now.slice(now.indexOf(edit) + 1));
      }
    },
    [run, refresh],
  );

  const start = useCallback(
    (text: string, model: string, keep: boolean, over: string) => {
      const input = { id: newId("plan"), over, text, keep, model };
      return send("start", input, { do: "start", ...input, run: "here" });
    },
    [send],
  );
  const again = useCallback((model: string) => void send("again", { model }, { do: "again", run: "here", model }), [send]);
  const change = useCallback((edit: Extract<Edit, { do: "settle" | "own" | "clear" }>) => void send("edit", { edit }, edit), [send]);
  const settle = useCallback((gap: string, as: State) => change({ do: "settle", gap, as }), [change]);
  const own = useCallback((id: string, step: string, who: string) => change({ do: "own", id, step, who }), [change]);
  const clear = useCallback(() => change({ do: "clear", id: shown.current.id }), [change]);
  return { plan, loaded: base !== undefined, failed, refresh, problem, start, again, settle, own, clear };
}

/** A plan that lives in this page only. */
export function useExample(): Held {
  const [plan, setPlan] = useState(EXAMPLE);
  return useMemo(
    () => ({
      plan,
      problem: undefined,
      settle: (gap, as) => setPlan((now) => apply(now, { do: "settle", gap, as }, now.since)),
      own: (id, step, who) => setPlan((now) => apply(now, { do: "own", id, step, who }, now.since)),
    }),
    [plan],
  );
}

/** The model the teammates answer on, and whether a check can run. `undefined` until read. */
export function useModel(): { id: string; ready: boolean } | undefined {
  const { value } = useLive<{ model: string }>("lab-context", "context");
  const { value: found } = useLive<{ model: string | null }>("dry-run", "ready", { model: value?.model ?? "none" });
  return value === undefined || found === undefined ? undefined : { id: value.model, ready: found.model !== null };
}

/** Where a half-written plan is kept in this browser, and whether the form is open over a plan: for a new one, or to edit it. */
export const DRAFT = "dry-run.draft";
export const WRITING = "dry-run.writing";
/** What is kept in this browser under `key`, or `first` when that is empty. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => {
    const kept = localStorage.getItem(key);
    return kept !== null && kept.trim() !== "" ? kept : first;
  });
  // A page reload closes the sheet, so it is written down as it changes.
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
