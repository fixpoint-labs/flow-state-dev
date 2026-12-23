/** The register as the screens hold it: the stored one with edits not yet answered on top, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorText, newId, useLive, useRun } from "./shared/page";
import { apply, type Edit, ELSEWHERE, NO_REGISTER, Refused, type Register, type Seen, stand, type Standing } from "./rules";

export interface Project {
  readonly folder: string;
  /** Why nothing can be reviewed, or empty. */
  readonly problem: string;
  readonly files: number;
  readonly next: { readonly files: number; readonly chars: number; readonly requests: number };
  readonly changed: readonly string[];
  readonly unread: readonly string[];
  readonly changedCount: number;
  readonly unreadCount: number;
  readonly skipped: readonly { readonly path: string; readonly why: string }[];
  readonly tests: number;
  readonly folders: readonly string[];
  readonly more: boolean;
  /** The models that may read the code, each with the one that checks what it finds. */
  readonly readers: readonly { readonly model: string; readonly second: string }[];
}
type Shown = { readonly register: Register; readonly seen: Readonly<Record<string, Seen>>; readonly running: boolean };
type Answered = Shown & { readonly refused?: string };

/** Everything the screens draw and do. */
export interface Held extends Shown {
  readonly sample: boolean;
  readonly project: Project;
  readonly standing: ReadonlyMap<string, Standing>;
  readonly problem: string | undefined;
  readonly dismiss: () => void;
  /** Resolves with whether it was taken. */
  readonly edit: (edit: Edit) => Promise<boolean>;
  readonly review: (model: string, everything: boolean) => void;
  readonly stop: () => void;
  /** The finding being tested in this window. */
  readonly testing: string | undefined;
  readonly test: (id: string, url: string | null) => void;
}
const standings = ({ register, seen }: Shown): ReadonlyMap<string, Standing> => new Map(register.findings.map((finding) => [finding.id, stand(finding, seen[finding.id])]));

const FLOW = "security-review";
/** Read again every `everyMs` while the window is in view. Teammates tells the page when the register changes, but not when a file does. */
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
    (model: string, everything: boolean) => {
      if (starting || reviewing.current) return;
      const id = newId("review");
      setStarted(id);
      setProblem(undefined);
      setTimeout(refresh, 400);
      run<{ refused?: string }>("review", { run: id, model, everything })
        .then(({ refused }) => refused !== undefined && setProblem(refused))
        .catch((error: unknown) => setProblem(`The review stopped. ${errorText(error)}`))
        .finally(() => {
          setStarted(undefined);
          refresh();
          readProject();
        });
    },
    [run, refresh, readProject, starting],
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
      void act("test", { id, send: url !== null, url: url ?? "" }).finally(() => setTesting(undefined));
    },
    [act],
  );
  const standing = useMemo(() => standings(shown), [shown]);
  const dismiss = useCallback(() => setProblem(undefined), []);
  const held = base === undefined || project === undefined ? undefined : { ...shown, running: shown.running || starting, sample: false, project, standing, problem, dismiss, edit, review, stop, testing, test };
  return { held, failed: failed ?? noProject, refresh: () => (refresh(), readProject()) };
}

/** The sample: it lives in this page only, and only the user's own decisions change it. */
export function useSample(first: Shown, project: Project): Held & { readonly startOver: () => void } {
  const [register, setRegister] = useState(first.register);
  const [problem, setProblem] = useState<string>();
  const shown = useMemo(() => ({ ...first, register }), [first, register]);
  const standing = useMemo(() => standings(shown), [shown]);
  // The screens leave out what would need the server, but for the request, which here is only played.
  const only = () => {};
  const send = (id: string, url: string | null) => {
    const finding = register.findings.find((one) => one.id === id);
    if (url === null || finding === undefined) return;
    const sent = finding.log.findLast((entry) => entry.do === "tested" && entry.sent !== null);
    const answer = sent?.do === "tested" && sent.sent !== null ? { ...sent.sent, request: `GET ${url}` } : { request: `GET ${url}`, answer: `302, sends the browser to ${ELSEWHERE}/, nothing in it`, result: "yes" as const, says: "Your app sent the browser to the address in the request." };
    setRegister(apply(register, { do: "tested", id, hash: first.seen[id]?.hash ?? "", changed: true, sent: answer, read: null }, Date.now()));
  };
  return {
    ...shown,
    startOver: () => (setRegister(first.register), setProblem(undefined)),
    sample: true,
    project,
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

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
