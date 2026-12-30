/** The register as the screens hold it: the stored one with edits not yet answered on top, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { apply, chosen, type Edit, ELSEWHERE, type Models, NO_REGISTER, type Project, Refused, type Register, type Seen, stand, type Standing } from "./rules";

type Shown = { readonly register: Register; readonly seen: Readonly<Record<string, Seen>>; readonly running: boolean };
type Answered = Shown & { readonly refused?: string };

export type Team = Pick<Models, "reader" | "second">;
export type Enabled = { readonly id: string; readonly available: boolean; /** The account that serves it. */ readonly via?: string; readonly reason?: string };

/** Everything the screens draw and do. */
export interface Held extends Shown {
  readonly sample: boolean;
  readonly project: Project;
  /** Who reads the code when the user chose nobody, or null when the team's model can't. */
  readonly models: Team | null;
  /** The models enabled in Settings, and why one can't be used now. */
  readonly enabled: readonly Enabled[];
  readonly standing: ReadonlyMap<string, Standing>;
  readonly problem: string | undefined;
  readonly dismiss: () => void;
  /** Resolves with whether it was taken. */
  readonly edit: (edit: Edit) => Promise<boolean>;
  readonly review: (everything: boolean, models: Models, note: string) => void;
  readonly stop: () => void;
  /** The finding being tested in this window. */
  readonly testing: string | undefined;
  readonly test: (id: string, url: string | null) => void;
}
const standings = ({ register, seen }: Shown): ReadonlyMap<string, Standing> => new Map(register.findings.map((finding) => [finding.id, stand(finding, seen[finding.id])]));

const FLOW = "security-review";
/** Read again every `everyMs` while the window is in view. Workstation tells the page when the register changes, but not when a file does. */
function useFresh(refresh: () => void, everyMs: number) {
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState !== "hidden" && refresh(), everyMs);
    return () => clearInterval(timer);
  }, [refresh, everyMs]);
}
export function useShown(everyMs: number) {
  const read = useLive<Shown>(FLOW, "show");
  useFresh(read.refresh, everyMs);
  return read;
}

/** The user's own register. */
export function useStored(): { held: Held | undefined; failed: string | undefined; refresh: () => void } {
  const [answered, setAnswered] = useState<Shown>();
  const [waiting, setWaiting] = useState<readonly Edit[]>([]);
  const [problem, setProblem] = useState<string>();
  const [testing, setTesting] = useState<string>();
  /** The review this window started, until the register knows it. */
  const [started, setStarted] = useState<string>();
  const run = useRun(FLOW);
  const reviewing = useRef(false);
  const { value, failed, refresh } = useShown(3_000);
  const { value: project, failed: noProject, refresh: readProject } = useLive<Project>(FLOW, "project");
  useFresh(readProject, 5_000);
  const [models, setModels] = useState<Team | null>();
  const [noModels, setNoModels] = useState<string>();
  // The app's one list, the same that Settings and a teammate's form pick from. It can change with no restart.
  const { value: context, failed: noList } = useLive<{ models: readonly Enabled[] }>("lab-context", "context");
  // Once is enough: another choice in Settings restarts Workstation, and the page with it.
  const readModels = useCallback(() => {
    setNoModels(undefined);
    run<{ models: Team | null }>("readers").then((answer) => setModels(answer.models), (error: unknown) => setNoModels(errorText(error)));
  }, [run]);
  useEffect(readModels, [readModels]);

  const accounts = useMemo(() => Object.fromEntries((context?.models ?? []).flatMap(({ id, via }) => (via === undefined ? [] : [[id, via]]))), [context]);
  const starting = started !== undefined && started !== (value?.register.review?.run ?? "") && started !== answered?.register.review?.run;
  // The newer of the last read and the last answer: a read that started before a change can land after it.
  const base = answered !== undefined && (value === undefined || answered.register.version > value.register.version) ? answered : value;
  reviewing.current = base?.running === true;
  useFresh(refresh, base?.running === true || starting ? 900 : 60_000);
  const shown = useMemo<Shown>(() => {
    const from = base ?? { register: NO_REGISTER, seen: {}, running: false };
    const register = waiting.reduce((now, edit) => {
      try {
        return apply(now, edit, Date.now());
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return now;
      }
    }, from.register);
    return { ...from, register };
  }, [base, waiting]);
  const latest = useRef(shown);
  latest.current = shown;

  const take = useCallback((done: Answered): boolean => {
    const { refused, ...next } = done;
    setAnswered((now) => (now === undefined || next.register.version >= now.register.version ? next : now));
    if (refused !== undefined) setProblem(refused);
    return refused === undefined;
  }, []);
  // Edits go out one after the other, in the order they were made.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const edit = useCallback(
    async (change: Edit): Promise<boolean> => {
      setProblem(undefined);
      try {
        apply(latest.current.register, change, Date.now());
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
      setWaiting((now) => [...now, change]);
      const sent = line.current.then(() => run<Answered>("edit", change as never));
      line.current = sent.catch(() => {});
      try {
        return take(await sent);
      } catch (error) {
        // It may have been stored and only the answer lost, so the next read decides.
        setProblem(`That wasn’t confirmed. The page shows what is saved. ${errorText(error)}`);
        refresh();
        return false;
      } finally {
        setWaiting((now) => now.filter((one) => one !== change));
        readProject();
      }
    },
    [run, refresh, readProject, take],
  );
  const review = useCallback(
    (everything: boolean, models: Models, note: string) => {
      if (starting || reviewing.current) return;
      const id = newId("review");
      setStarted(id);
      setProblem(undefined);
      setTimeout(refresh, 400);
      run<{ refused?: string }>("review", { run: id, models, accounts, everything, note })
        .then(({ refused }) => refused !== undefined && setProblem(refused))
        .catch((error: unknown) => setProblem(`The review stopped. ${errorText(error)}`))
        .finally(() => {
          setStarted(undefined);
          refresh();
          readProject();
        });
    },
    [run, refresh, readProject, starting, accounts],
  );
  const act = useCallback((action: string, input: Record<string, unknown>) => run<Answered>(action, input).then(take, (error: unknown) => (setProblem(errorText(error)), refresh())), [run, refresh, take]);
  const stop = useCallback(() => {
    const now = latest.current.register.review;
    if (now !== null) void act("stop", { run: now.run }).then(readProject);
  }, [act, readProject]);
  const test = useCallback(
    (id: string, url: string | null) => {
      setProblem(undefined);
      setTesting(id);
      void act("test", { id, send: url !== null, url: url ?? "", accounts }).finally(() => setTesting(undefined));
    },
    [act, accounts],
  );
  const standing = useMemo(() => standings(shown), [shown]);
  const dismiss = useCallback(() => setProblem(undefined), []);
  const held = base === undefined || project === undefined || models === undefined || context === undefined ? undefined : { ...shown, running: shown.running || starting, sample: false, project, models, enabled: context.models, standing, problem, dismiss, edit, review, stop, testing, test };
  return { held, failed: failed ?? noProject ?? noModels ?? noList, refresh: () => (refresh(), readProject(), readModels()) };
}

/** The sample: it lives in this page only, and only the user's own decisions change it. */
export function useSample(first: Shown, project: Project, models: Team): Held & { readonly startOver: () => void } {
  const [register, setRegister] = useState(first.register);
  const [problem, setProblem] = useState<string>();
  const shown = useMemo(() => ({ ...first, register }), [first, register]);
  const standing = useMemo(() => standings(shown), [shown]);
  // The screens leave out what would need the server, but for the request, which here is only played.
  const only = () => {};
  const send = (id: string, url: string | null) => {
    if (url === null) return;
    // On the newest one: the address may have been changed by this same press.
    setRegister((now) => played(now, id, url));
  };
  const played = (now: Register, id: string, url: string): Register => {
    const finding = now.findings.find((one) => one.id === id);
    if (finding === undefined) return now;
    const sent = finding.log.findLast((entry) => entry.do === "tested" && entry.sent !== null);
    const answer = sent?.do === "tested" && sent.sent !== null ? { ...sent.sent, request: `GET ${url}` } : { request: `GET ${url}`, answer: `302, sends the browser to ${ELSEWHERE}/, nothing in it`, result: "yes" as const, says: "Your app sent the browser to the address in the request." };
    return apply(now, { do: "tested", id, hash: first.seen[id]?.hash ?? "", changed: true, sent: { ...answer, chosen: chosen(finding) }, read: null }, Date.now());
  };
  return {
    ...shown,
    startOver: () => (setRegister(first.register), setProblem(undefined)),
    sample: true,
    project,
    models,
    enabled: [],
    standing,
    problem,
    dismiss: () => setProblem(undefined),
    edit: async (change) => {
      try {
        setRegister(apply(register, change, Date.now()));
        setProblem(undefined);
        return true;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
    },
    review: only,
    stop: only,
    testing: undefined,
    test: send,
  };
}
