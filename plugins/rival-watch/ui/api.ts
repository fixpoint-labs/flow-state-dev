/** The watch as the screens hold it: the stored one, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { errorText, messageTeammate, useLive, usePageClient, useRun, useTeam } from "./shared/page";
import { type Act, apply, type Change, messageFor, Refused, type Watch } from "./rules";

const FLOW = "rival-watch";
export interface Row {
  readonly pages: number;
  readonly fresh: number;
  readonly newest: string | null;
}
export const useRow = () => useLive<Row>(FLOW, "row").value;

export interface Teammate {
  readonly id: string;
  readonly name: string;
}
/** Everyone a request can go to, Writer first: drafting is what it is there for. */
export function useTeammates(): readonly Teammate[] {
  const team = useTeam();
  return useMemo(() => {
    const listed = (team ?? []).map((one) => ({ id: one.id, name: one.name ?? one.id }));
    return listed.sort((a, b) => Number(b.id === "teammates.writer") - Number(a.id === "teammates.writer"));
  }, [team]);
}

/** What a screen can do, stored or sample alike. Each resolves to whether it held; when not, `problem` says why. */
export interface Held {
  readonly watch: Watch;
  readonly problem: string | undefined;
  /** What the last check came to, in words. */
  readonly said: string;
  /** What this window waits for, by name. */
  readonly busy: string | undefined;
  readonly add: (url: string, rival: string) => Promise<boolean>;
  readonly check: () => Promise<boolean>;
  readonly accept: (page: string) => Promise<boolean>;
  readonly stop: (page: string) => Promise<boolean>;
  readonly again: (id: string) => Promise<boolean>;
  readonly act: (act: Act) => Promise<boolean>;
  readonly handOver: (change: Change, to: Teammate, request: string) => Promise<boolean>;
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What a check found, against the watch before it. */
function outcome(before: Watch, after: Watch): string {
  const known = new Set(before.changes.map((one) => one.id));
  const news = after.changes.filter((one) => !known.has(one.id));
  const troubled = after.pages.filter((page) => page.trouble !== null).length;
  const parts = [
    news.length === 0 ? "Nothing new." : news.length === 1 ? "1 page changed." : `${news.length} pages changed.`,
    ...(troubled === 0 ? [] : [troubled === 1 ? "1 page couldn't be read as usual." : `${troubled} pages couldn't be read as usual.`]),
  ];
  return parts.join(" ");
}

/** The user's stored watch. */
export function useStoredWatch(): Omit<Held, "watch"> & { readonly watch: Watch | undefined; readonly failed: string | undefined; readonly refresh: () => void } {
  const { value, failed, refresh } = useLive<Watch>(FLOW, "show");
  const client = usePageClient();
  const run = useRun(FLOW);
  const [answered, setAnswered] = useState<Watch>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState("");
  // The newer of the last read and the last answer: a read that began before a change can land after it.
  const watch = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const latest = useRef(watch);
  latest.current = watch;

  const send = useCallback(
    async (action: string, input: Record<string, unknown>, name?: string): Promise<Watch | undefined> => {
      setProblem(undefined);
      if (name !== undefined) setBusy(name);
      try {
        const done = await run<{ watch: Watch; refused?: string }>(action, input);
        setAnswered((now) => (now !== undefined && now.version > done.watch.version ? now : done.watch));
        if (done.refused === undefined) return done.watch;
        setProblem(done.refused);
      } catch (error) {
        // It may have been stored and only the answer lost, so the next read decides.
        setProblem(`Teammates didn't confirm that. What you see is what is saved. ${errorText(error)}`);
      } finally {
        if (name !== undefined) setBusy(undefined);
        refresh();
      }
      return undefined;
    },
    [run, refresh],
  );
  const act = useCallback(async (one: Act) => (await send("act", { act: one })) !== undefined, [send]);
  const check = useCallback(async () => {
    const before = latest.current;
    setSaid("");
    const after = await send("check", { which: "all" }, "check");
    if (after !== undefined && before !== undefined) setSaid(outcome(before, after));
    return after !== undefined;
  }, [send]);
  const handOver = useCallback(
    async (change: Change, to: Teammate, request: string) => {
      // Claimed first, so two windows never hand the same thing over twice.
      if (!(await act({ do: "handing", id: change.id, to: to.id, name: to.name, request }))) return false;
      try {
        const sent = await messageTeammate(client, to.id, messageFor(change, request));
        return await act({ do: "handed", id: change.id, ...sent });
      } catch (error) {
        await act({ do: "notHanded", id: change.id });
        setProblem(`${to.name} didn't get it. ${errorText(error)}`);
        return false;
      }
    },
    [act, client],
  );
  useAnswers(client, watch, act);
  return {
    watch,
    failed,
    refresh,
    problem,
    said,
    busy,
    check,
    act,
    handOver,
    add: async (url, rival) => (await send("watch", { url, rival, timeZone: timeZone() }, "add")) !== undefined,
    accept: async (page) => (await send("accept", { page }, `accept ${page}`)) !== undefined,
    stop: async (page) => (await send("stop", { page })) !== undefined,
    again: async (id) => (await send("again", { id }, `again ${id}`)) !== undefined,
  };
}

/** Fetch the answer to everything handed over, also when it came while no window was open. */
function useAnswers(client: Client, watch: Watch | undefined, act: (act: Act) => Promise<boolean>): void {
  const waiting = useRef(new Set<string>());
  useEffect(() => {
    for (const { id, handoff } of watch?.changes ?? []) {
      if (handoff?.state !== "sent" || waiting.current.has(handoff.requestId)) continue;
      const { flow, requestId } = handoff;
      waiting.current.add(requestId);
      client
        .flow(flow)
        .request(requestId)
        .result()
        .then(
          (done) => act({ do: "answered", id, requestId, answer: done.status === "completed" && typeof done.output === "string" && done.output.trim() !== "" ? done.output : null }),
          // Not heard this time: the next read asks again.
          () => void waiting.current.delete(requestId),
        );
    }
  }, [client, watch, act]);
}

/** A watch that lives in this page only. `draft` stands in for a teammate's answer. */
export function useSampleWatch(sample: () => Watch, draft: string): Held {
  const [watch, setWatch] = useState(sample);
  const [problem, setProblem] = useState<string>();
  const act = useCallback(async (one: Act) => {
    try {
      setWatch((now) => apply(now, one, Date.now()));
      return true;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      setProblem(error.message);
      return false;
    }
  }, []);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const never = async () => false;
  return {
    watch,
    problem,
    said: "",
    busy: undefined,
    act,
    add: never,
    check: never,
    accept: never,
    stop: never,
    again: never,
    handOver: async (change, to, request) => {
      await act({ do: "handing", id: change.id, to: to.id, name: to.name, request });
      await act({ do: "handed", id: change.id, flow: "", sessionId: "", requestId: "sample" });
      timer.current = setTimeout(() => void act({ do: "answered", id: change.id, requestId: "sample", answer: draft }), 1_600);
      return true;
    },
  };
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first = ""): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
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
