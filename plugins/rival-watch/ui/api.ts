/** The watch as the screens hold it: the stored one, or the sample, which only the page has. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { errorText, messageTeammate, useLive, usePageClient, useRun, useTeam } from "./shared/page";
import { type Act, apply, type Change, isNews, LONGEST, messageFor, Refused, type Watch } from "./rules";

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
/**
 * The one teammate a request can go to. A suggestion comes from a rival's page, so it never goes to somebody
 * who can file tasks or change code. Undefined while the team isn't read, or without a Writer on it.
 */
export function useWriter(): Teammate | undefined {
  const team = useTeam();
  return useMemo(() => {
    const writer = team?.find((one) => one.id === "teammates.writer");
    return writer && { id: writer.id, name: writer.name ?? "Writer" };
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
  const found = after.changes.filter((one) => !known.has(one.id));
  const news = found.filter(isNews);
  return news.length === 0 ? (found.length === 0 ? "Nothing new." : "Only minor changes.") : news.length === 1 ? "1 page changed." : `${news.length} pages changed.`;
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
  /** `act` for what goes on by itself: a failure is thrown, for whoever keeps trying, and not shown. */
  const record = useCallback(
    async (one: Act) => {
      const done = await run<{ watch: Watch }>("act", { act: one });
      setAnswered((now) => (now !== undefined && now.version > done.watch.version ? now : done.watch));
    },
    [run],
  );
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
      const claimed = await send("act", { act: { do: "handing", id: change.id, to: to.id, name: to.name, request } });
      const at = claimed?.changes.find((one) => one.id === change.id)?.handover?.at;
      if (at === undefined) return false;
      try {
        const sent = await messageTeammate(client, to.id, messageFor(change, request, latest.current?.about));
        // Written down here first: the message is out, whatever becomes of the save.
        localStorage.setItem(sentKey(change.id), JSON.stringify({ at, ...sent }));
        setOwed((n) => n + 1);
        return true;
      } catch (error) {
        await record({ do: "notHanded", id: change.id, at }).catch(() => undefined);
        setProblem(`Couldn't confirm that ${to.name} got it. ${errorText(error)}`);
        return false;
      }
    },
    [send, record, client],
  );
  const [owed, setOwed] = useState(0);
  useOutcomes(client, watch, record, owed);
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

const sentKey = (id: string) => `rival-watch.sent.${id}`;
const TRY_AGAIN = 3_000;
/**
 * See every handover through: save where a message went, then fetch its answer. Both are tried until they
 * hold, also after a reload, and also when the answer came while no window was open.
 */
function useOutcomes(client: Client, watch: Watch | undefined, record: (act: Act) => Promise<void>, owed: number): void {
  const running = useRef(new Set<string>());
  const [round, setRound] = useState(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    /** Run `job` once at a time; `false` or a failure tries it again in a while. */
    const see = (key: string, job: () => Promise<boolean>) => {
      if (running.current.has(key)) return;
      running.current.add(key);
      void job()
        .catch(() => false)
        .then((held) => {
          if (held) return;
          const timer = setTimeout(() => {
            timers.current.delete(timer);
            running.current.delete(key);
            setRound((n) => n + 1);
          }, TRY_AGAIN);
          timers.current.add(timer);
        });
    };
    for (const { id, handover } of watch?.changes ?? []) {
      if (handover === null) continue;
      const { flow, requestId, at } = handover;
      const kept = localStorage.getItem(sentKey(id));
      const sent = kept === null ? undefined : (JSON.parse(kept) as { at: number; flow: string; sessionId: string; requestId: string });
      // Only of this very handover: this window may still show an older one.
      if (sent?.at === at) {
        if (requestId === "") see(`sent ${sent.requestId}`, () => record({ do: "handed", id, ...sent }).then(() => true));
        else localStorage.removeItem(sentKey(id));
      }
      if (handover.state === "sent")
        see(`answer ${requestId}`, async () => {
          const done = await client.flow(flow).request(requestId).result();
          // Waiting for the user's yes in the teammate's own conversation: the answer is still to come.
          if (done.status === "suspended") return false;
          const answer = done.status === "completed" && typeof done.output === "string" ? done.output.trim() : "";
          await record({ do: "answered", id, requestId, answer: answer === "" ? null : answer.slice(0, LONGEST.answer) });
          return true;
        });
    }
  }, [client, watch, record, round, owed]);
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
      const at = Date.now();
      setWatch((now) => apply(now, { do: "handing", id: change.id, to: to.id, name: to.name, request }, at));
      await act({ do: "handed", id: change.id, at, flow: "", sessionId: "", requestId: "sample" });
      timer.current = setTimeout(() => void act({ do: "answered", id: change.id, requestId: "sample", answer: draft }), 1_600);
      return true;
    },
  };
}

/** Something typed or chosen, kept in this browser under `key`; `undefined` until then, which an emptied field is not. */
export function useKept(key: string): [string | undefined, (value: string | undefined) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? undefined);
  const set = useCallback(
    (next: string | undefined) => {
      setValue(next);
      if (next === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    },
    [key],
  );
  return [value, set];
}

/** Copy a text, and what came of it in words. */
export function useCopy(): [string | undefined, (text: string) => Promise<void>] {
  const [said, setSaid] = useState<string>();
  const copy = async (text: string) => {
    try {
      // Missing on a page served over plain HTTP from another machine.
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch {
      setSaid("This browser didn't allow copying here.");
    }
  };
  return [said, copy];
}

/** Put the keyboard on the first of `targets` that is there once the screen has caught up: what was pressed may be gone. */
export function focusOn(...targets: string[]): void {
  setTimeout(() => {
    for (const target of targets) {
      const found = document.querySelector<HTMLElement>(`.rw-root ${target}`);
      if (found !== null) return found.focus();
    }
  }, 30);
}
