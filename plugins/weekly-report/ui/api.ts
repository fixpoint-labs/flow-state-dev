/** What the screens read and change: the reports the user keeps, and what the conversations recorded. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Client } from "@flow-state-dev/client";
import { errorText, useLive, usePageClient, useRun } from "./shared/page";
import { type History, historyOf, recordOfRow, type Records, recordsOf } from "./history";
import { type Act, apply, type Fact, type Kept, Refused, type Report } from "./rules";

const FLOW = "weekly-report";
export interface Shelf {
  readonly reports: readonly Kept[];
  readonly held: readonly { readonly fact: Fact; readonly week: string | null }[];
}
export const useShelf = () => useLive<Shelf>(FLOW, "shelf");

/** Keep a reply for the report, or let it go again. */
export function useHold() {
  const run = useRun(FLOW);
  return useCallback((week: string, fact: Fact, on: boolean) => run("hold", { week, fact, on }), [run]);
}

/** The report of one week as this window holds it, and what the user can do to it. */
export interface Held {
  readonly report: Report | null | undefined;
  readonly act: (act: Act) => void;
  /** Why something wasn't done. */
  readonly problem: string | undefined;
  /** Set while changes wait because the last try to save failed: how many, and why. */
  readonly unsaved?: { readonly count: number; readonly why: string; readonly retry: () => void };
  readonly busy: boolean;
}

/** The later of a read and an answer. Undefined as long as nothing was read: that isn't the same as no report. */
const newer = (read: Report | null | undefined, answer: Report | null | undefined) => (answer == null || (read != null && read.version >= answer.version) ? read : answer);

interface Outbox {
  /** Made here and not saved yet, in order. They show at once. */
  readonly waiting: readonly Act[];
  readonly stuck?: string;
  readonly problem?: string;
  readonly answered: Report | null;
}
/** Changes on their way, by user and week. It outlives the screen, so leaving a week loses none of them. */
class Sender {
  state: Outbox = { waiting: [], answered: null };
  private readonly listeners = new Set<() => void>();
  private sending = false;
  readonly subscribe = (changed: () => void) => {
    this.listeners.add(changed);
    return () => void this.listeners.delete(changed);
  };
  set(more: Partial<Outbox>) {
    this.state = { ...this.state, ...more };
    for (const changed of this.listeners) changed();
  }
  /** One after the other. The first that fails stops the rest, so nothing is approved without the change before it. */
  async send(save: (act: Act) => Promise<{ report: Report | null; refused?: string }>) {
    if (this.sending) return;
    this.sending = true;
    this.set({ stuck: undefined });
    while (this.state.waiting.length > 0) {
      const act = this.state.waiting[0]!;
      try {
        const { report, refused } = await save(act);
        const rest = this.state.waiting.slice(1);
        const words = "text" in act ? `“${act.text}” wasn’t saved. ` : "";
        this.set({ answered: newer(this.state.answered, report) ?? null, ...(refused === undefined ? { waiting: rest } : { waiting: rest.filter((one) => one.do !== "approve"), problem: words + refused }) });
      } catch (error) {
        this.set({ stuck: errorText(error) });
        break;
      }
    }
    this.sending = false;
  }
}
const senders = new Map<string, Sender>();
function senderOf(key: string): Sender {
  if (!senders.has(key)) senders.set(key, new Sender());
  return senders.get(key)!;
}

/** The user's stored report of `week`. */
export function useStoredReport(week: string): Held & { readonly draft: (of: { from: number; until: number; facts: readonly Fact[] }) => Promise<void>; readonly drafting: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const { value, failed, refresh } = useLive<Report | null>(FLOW, "report", { week });
  const run = useRun(FLOW);
  const sender = senderOf(`${usePageClient().userId} ${week}`);
  const { waiting, stuck, problem, answered } = useSyncExternalStore(sender.subscribe, () => sender.state);
  const [drafting, setDrafting] = useState(false);
  // The newer of the last read and the last answer: a read that began before a change can land after it.
  const base = newer(value, answered);
  const report = useMemo(
    () =>
      waiting.reduce((now, act) => {
        try {
          return now == null ? now : apply(now, act, now.version);
        } catch {
          return now; // The server says why.
        }
      }, base),
    [base, waiting],
  );
  const send = useCallback(() => void sender.send((act) => run("act", { week, act })).then(refresh), [sender, run, week, refresh]);
  const act = useCallback(
    (one: Act) => {
      sender.set({ problem: undefined, waiting: [...sender.state.waiting, one] });
      send();
    },
    [sender, send],
  );
  const draft = useCallback(
    async (of: { from: number; until: number; facts: readonly Fact[] }) => {
      sender.set({ problem: undefined });
      setDrafting(true);
      try {
        const { report: made, refused } = await run<{ report: Report | null; refused?: string }>("draft", { week, ...of });
        sender.set({ answered: newer(sender.state.answered, made) ?? null, problem: refused });
      } catch (error) {
        sender.set({ problem: `The draft wasn’t made. ${errorText(error)}` });
      }
      refresh();
      setDrafting(false);
    },
    [sender, run, week, refresh],
  );
  const unsaved = stuck === undefined ? undefined : { count: waiting.length, why: stuck, retry: send };
  return { report: report?.status === "none" ? null : report, act, draft, drafting, problem, unsaved, busy: waiting.length > 0, failed, refresh };
}

/** A report that lives in this page only, for the sample. */
export function usePageReport(first: () => Report, now: number): Held {
  const [report, setReport] = useState(first);
  const [problem, setProblem] = useState<string>();
  const act = useCallback(
    (one: Act) => {
      setProblem(undefined);
      setReport((held) => {
        try {
          return apply(held, one, Math.max(now, held.version + 1));
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
          // Not while React draws: this function can run twice.
          queueMicrotask(() => setProblem(error.message));
          return held;
        }
      });
    },
    [now],
  );
  return { report, act, problem, busy: false };
}

// What the conversations recorded --------------------------------------------------------------

const ROSTER = "workforce-roster";
type Listed = { id: string; flow: string; name: string | null };
type Task = Record<string, unknown> & { id: string; ownerSessionId: string; owner: string; run: { sessionId: string } | null };

/** `began`: when the read started, so it can be told whether something moved during it or since. `status`: of its latest turn then. */
type Read = { readonly updatedAt: number; readonly began: number; readonly status: string | undefined; readonly records: Records };
/** How far back is read: the weeks that can be drafted, and what was still open then. */
const REACH = 30 * 86_400_000;
/** How long after the last known change of a conversation a read may still have missed a part of it. */
const SETTLES = 5_000;
/** A message from another teammate can add to a conversation and move none of its times, so even a settled one is read again after this. */
const HOLDS = 5 * 60_000;
/** What was read of each conversation, by user, kept while the page is open so the sheet opens at once the next time. */
const reads = new Map<string, Map<string, Read>>();
const PAGE = 2_000;
const AT_ONCE = 4;

async function readConversation(client: Client, id: string, mine: boolean): Promise<Records> {
  const items: unknown[] = [];
  for (let offset = 0; ; ) {
    const page = await client.sessions.state(id, { includeItems: true, itemTypes: ["data", "suspension", "suspension_resume"], offset, limit: PAGE });
    items.push(...(page.items ?? []));
    if (page.pagination?.hasMore !== true || page.pagination.nextOffset <= offset) return recordsOf(id, items, mine);
    offset = page.pagination.nextOffset;
  }
}

/** The conversations and task runs that changed since `since`. */
async function changedSince(client: Client, since: number) {
  const found: Awaited<ReturnType<Client["sessions"]["list"]>> = [];
  for (let offset = 0; offset < 5_000; offset += 200) {
    const page = await client.sessions.list({ include: ["dispatch-runs", "status"], limit: 200, offset });
    found.push(...page.filter((session) => session.updatedAt >= since));
    // Newest first, so an older one ends it. A page can be short without being the last.
    if (page.length === 0 || page.some((session) => session.updatedAt < since)) break;
  }
  return found;
}

export interface OnRecord {
  /** `undefined` until everything was read once. */
  readonly history: History | undefined;
  readonly progress: { readonly done: number; readonly of: number } | undefined;
  /** How many conversations couldn't be read. */
  readonly unread: number;
  readonly failed: string | undefined;
  readonly refresh: () => void;
  /** A teammate's name by its id. */
  readonly nameOf: (id: string | null) => string | undefined;
}

export function useRecord(): OnRecord {
  const client = usePageClient();
  const rows = useLive<{ tasks: Task[] }>(ROSTER, "inbox", { done: true });
  const team = useLive<Listed[]>(ROSTER, "roster");
  const mine = useMemo(() => {
    if (!reads.has(client.userId)) reads.set(client.userId, new Map());
    return reads.get(client.userId)!;
  }, [client]);
  const [state, setState] = useState<{ version: number; whole: boolean; unread: number; failed?: string; progress?: OnRecord["progress"] }>({ version: 0, whole: false, unread: 0 });
  const flows = team.value === undefined ? undefined : [...new Set(team.value.map((one) => one.flow))].sort().join(" ");
  const tasks = rows.value?.tasks;

  const held = useRef(tasks);
  held.current = tasks;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const running = useRef<"no" | "yes" | "again">("no");
  const read = useCallback(async () => {
    if (flows === undefined) return;
    if (running.current !== "no") return void (running.current = "again");
    do {
      running.current = "yes";
      try {
        const kinds = new Set(flows.split(" "));
        // A plugin's own actions run in sessions too; only the team's conversations and what they started hold work.
        const all = (await changedSince(client, Date.now() - REACH)).filter((session) => kinds.has(session.flowKind) || session.parentSessionId != null);
        const ids = new Set(all.map((session) => session.id));
        for (const id of mine.keys()) if (!ids.has(id)) mine.delete(id);
        // A conversation's own time moves when a turn starts, not with each thing the turn records. Its tasks tell the rest.
        const moved = new Map<string, number>();
        for (const task of held.current ?? []) for (const id of [task.ownerSessionId, task.run?.sessionId]) if (id != null) moved.set(id, Math.max(moved.get(id) ?? 0, Number(task.updatedAt) || 0));
        const stale = all.filter((session) => {
          const last = mine.get(session.id);
          if (last === undefined) return true;
          const settled = last.status !== "in_progress" && last.status === session.requestStatus && last.updatedAt === session.updatedAt && Date.now() - last.began < HOLDS && last.began > Math.max(session.updatedAt, moved.get(session.id) ?? 0) + SETTLES;
          // One that keeps changing is read again only now and then: a long one is a lot to read.
          return !settled && Date.now() - last.began > 3_000;
        });
        const of = stale.length;
        let done = 0;
        let unread = 0;
        const next = async (): Promise<void> => {
          const session = stale.shift();
          if (session === undefined || !live.current) return;
          const began = Date.now();
          try {
            mine.set(session.id, { updatedAt: session.updatedAt, began, status: session.requestStatus, records: await readConversation(client, session.id, session.parentSessionId == null) });
          } catch {
            unread += 1;
          }
          done += 1;
          if (live.current) setState((now) => (now.whole ? now : { ...now, progress: { done, of } }));
          return next();
        };
        await Promise.all(Array.from({ length: AT_ONCE }, next));
        if (live.current) setState((now) => ({ version: of === 0 && now.whole ? now.version : now.version + 1, whole: true, unread }));
      } catch (error) {
        if (live.current) setState((now) => ({ ...now, failed: errorText(error) }));
      }
    } while ((running.current as string) === "again" && live.current);
    running.current = "no";
  }, [client, flows, mine]);

  // Now, whenever a task changes, and now and then for what no task tells.
  useEffect(() => void read(), [read, tasks]);
  useEffect(() => {
    const timer = setInterval(() => void read(), 15_000);
    return () => clearInterval(timer);
  }, [read]);

  const history = useMemo(() => {
    if (!state.whole || tasks === undefined) return undefined;
    const owners = new Map(tasks.filter((task) => task.owner.startsWith("@")).map((task) => [task.ownerSessionId, task.owner.slice(1)]));
    const records = [...mine.values()].map(({ records: one }) => {
      const who = owners.get(one.sessionId);
      return who === undefined ? one : { ...one, who };
    });
    return historyOf([...records, ...tasks.map(recordOfRow)]);
  }, [state.whole, state.version, tasks, mine]);

  const names = useMemo(() => new Map(team.value?.map((one) => [one.id, one.name] as const)), [team.value]);
  const nameOf = useCallback((id: string | null) => (id === null ? undefined : (names.get(id) ?? id.split(".").at(-1))), [names]);
  const refresh = useCallback(() => {
    rows.refresh();
    team.refresh();
    void read();
  }, [rows, team, read]);
  return { history, progress: state.progress, unread: state.unread, failed: rows.failed ?? team.failed ?? state.failed, refresh, nameOf };
}
