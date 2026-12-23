/** The past as the screens read it: every conversation that changed in the last month, the live task list, and the links the user made. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { useAction } from "@flow-state-dev/react";
import { errorText, type Listed, newId, ROSTER, useLive, usePageClient } from "./shared/page";
import { type LinkEdit, type Links, NO_LINKS, tie } from "../kit/links";
import { type History, historyOf, MONTH, recordOfRow, type Records, recordsOf, recordsOfOpen } from "./rules";

type Row = Record<string, unknown> & { id: string; ownerSessionId: string; owner: string; createdAt: number | null; run: { sessionId: string } | null };
/** Every task the user's conversations hold, live, ended ones too. */
const useRows = (every: number) => useLive<{ tasks: Row[]; items: Record<string, unknown>[] }>(ROSTER, "inbox", { done: true }, every);

/** How many tasks finished and failed since `at`, for the sidebar. That row is always there, so it looks once a minute. `undefined` until read. */
export function useEndedSince(at: number): { readonly done: number; readonly failed: number } | undefined {
  const { value } = useRows(60_000);
  const count = (status: string) => value!.tasks.filter((task) => task.status === status && Number(task.completedAt ?? 0) >= at).length;
  return value === undefined ? undefined : { done: count("done"), failed: count("failed") };
}

/** `began`: when the read started, so it can be told whether something moved during it or since. `status`: of its latest turn then. */
type Read = { readonly updatedAt: number; readonly began: number; readonly status: string | undefined; readonly records: Records };
/** How long after the last known change of a conversation a read may still have missed a part of it. */
const SETTLES = 5_000;
/** A message from another teammate can add to a conversation and move none of its times, so even a settled one is read again after this. */
const HOLDS = 5 * 60_000;
/** What was read of each conversation, by user, kept while the page is open so the sheet opens at once the next time. */
const kept = new Map<string, Map<string, Read>>();
const PAGE = 2_000;
const AT_ONCE = 4;
/** How soon a conversation that keeps changing is read again, at most. */
const AGAIN = 3_000;

async function readConversation(client: Client, id: string, mine: boolean): Promise<Records> {
  const items: unknown[] = [];
  const itemTypes = ["data", "suspension", "suspension_resume", ...(mine ? ["message"] : [])];
  for (let offset = 0; ; ) {
    const page = await client.sessions.state(id, { includeItems: true, itemTypes, offset, limit: PAGE });
    items.push(...(page.items ?? []));
    if (page.pagination?.hasMore !== true || page.pagination.nextOffset <= offset) return recordsOf(id, items, mine);
    offset = page.pagination.nextOffset;
  }
}

/** The conversations and task runs that changed since `since`, newest first. */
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

export interface Past {
  /** `undefined` until everything was read once. */
  readonly history: History | undefined;
  /** How far the first read is. */
  readonly progress: { readonly done: number; readonly of: number } | undefined;
  /** How many conversations couldn't be read. */
  readonly unread: number;
  /** Why nothing, or nothing newer, can be shown. */
  readonly failed: string | undefined;
  readonly refresh: () => void;
  /** A teammate's name by its id. */
  readonly nameOf: (id: string | undefined) => string | undefined;
}

export function usePast(): Past {
  const client = usePageClient();
  const rows = useRows(10_000);
  const team = useLive<Listed[]>(ROSTER, "roster", {}, 10_000);
  const reads = useMemo(() => {
    if (!kept.has(client.userId)) kept.set(client.userId, new Map());
    return kept.get(client.userId)!;
  }, [client]);
  const [state, setState] = useState<{ version: number; whole: boolean; unread: number; failed?: string; progress?: Past["progress"] }>({ version: 0, whole: false, unread: 0 });
  const flows = team.value === undefined ? undefined : [...new Set(team.value.map((one) => one.flow))].sort().join(" ");
  const tasks = rows.value?.tasks;
  const items = rows.value?.items;

  const held = useRef(tasks);
  held.current = tasks;
  const live = useRef(true);
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      clearTimeout(later.current);
    };
  }, []);
  const running = useRef<"no" | "yes" | "again">("no");
  const again = useRef<() => Promise<void>>(async () => undefined);
  const read = useCallback(async () => {
    if (flows === undefined) return;
    if (running.current !== "no") return void (running.current = "again");
    do {
      running.current = "yes";
      try {
        const kinds = new Set(flows.split(" "));
        // A plugin's own actions run in sessions too; only the team's conversations and what they started hold work.
        const all = (await changedSince(client, Date.now() - MONTH)).filter((session) => kinds.has(session.flowKind) || session.parentSessionId != null);
        const ids = new Set(all.map((session) => session.id));
        for (const id of reads.keys()) if (!ids.has(id)) reads.delete(id);
        // A conversation's own time moves when a turn starts, not with each thing the turn records. Its tasks tell the rest.
        const moved = new Map<string, number>();
        for (const task of held.current ?? []) for (const id of [task.ownerSessionId, task.run?.sessionId]) if (id != null) moved.set(id, Math.max(moved.get(id) ?? 0, Number(task.updatedAt) || 0));
        let soon = false;
        const stale = all.filter((session) => {
          const last = reads.get(session.id);
          if (last === undefined) return true;
          const settled = last.status !== "in_progress" && last.status === session.requestStatus && last.updatedAt === session.updatedAt && Date.now() - last.began < HOLDS && last.began > Math.max(session.updatedAt, moved.get(session.id) ?? 0) + SETTLES;
          // One that keeps changing is read again only now and then: a long one is a lot to read.
          const rested = Date.now() - last.began > AGAIN;
          // It moved right after it was read, and nothing else may come to have it read again.
          if (!settled && !rested && session.requestStatus !== "in_progress") soon = true;
          return !settled && rested;
        });
        let done = 0;
        let unread = 0;
        const next = async (): Promise<void> => {
          const session = stale.shift();
          if (session === undefined || !live.current) return;
          const began = Date.now();
          try {
            reads.set(session.id, { updatedAt: session.updatedAt, began, status: session.requestStatus, records: await readConversation(client, session.id, session.parentSessionId == null) });
          } catch {
            unread += 1;
          }
          done += 1;
          if (live.current) setState((now) => (now.whole ? now : { ...now, progress: { done, of } }));
          return next();
        };
        const of = stale.length;
        await Promise.all(Array.from({ length: AT_ONCE }, next));
        if (live.current) setState((now) => ({ version: of === 0 && now.whole ? now.version : now.version + 1, whole: true, unread }));
        clearTimeout(later.current);
        if (soon && live.current) later.current = setTimeout(() => void again.current(), AGAIN);
      } catch (error) {
        if (live.current) setState((now) => ({ ...now, failed: errorText(error) }));
      }
    } while ((running.current as string) === "again" && live.current);
    running.current = "no";
  }, [client, flows, reads]);
  again.current = read;

  // Now, whenever a task changes, and now and then for what no task tells.
  useEffect(() => void read(), [read, tasks]);
  useEffect(() => {
    const timer = setInterval(() => void read(), 15_000);
    return () => clearInterval(timer);
  }, [read]);

  const history = useMemo(() => {
    if (!state.whole || tasks === undefined) return undefined;
    const owners = new Map(tasks.filter((task) => task.owner.startsWith("@")).map((task) => [task.ownerSessionId, task.owner.slice(1)]));
    const records = [...reads.values()].map(({ records: one }) => {
      const who = owners.get(one.sessionId);
      return who === undefined ? one : { ...one, who };
    });
    return historyOf([...recordsOfOpen(items ?? []), ...records, ...tasks.map(recordOfRow)]);
  }, [state.whole, state.version, tasks, items, reads]);

  const names = useMemo(() => new Map(team.value?.map((one) => [one.id, one.name] as const)), [team.value]);
  const nameOf = useCallback((id: string | undefined) => (id === undefined ? undefined : (names.get(id) ?? id.split(".").at(-1))), [names]);
  const refresh = useCallback(() => {
    rows.refresh();
    team.refresh();
    void read();
  }, [rows, team, read]);
  return { history, progress: state.progress, unread: state.unread, failed: rows.failed ?? team.failed ?? state.failed, refresh, nameOf };
}

export interface HeldLinks extends Links {
  readonly link: (edit: LinkEdit) => void;
  readonly problem: string | undefined;
}

/** Links that live in this page only, for the sample. */
export function usePageLinks(): HeldLinks {
  const [now, setNow] = useState(NO_LINKS);
  return useMemo(() => ({ ...now, link: (edit) => setNow((held) => tie(held, edit)), problem: undefined }), [now]);
}

/** The user's stored links, with changes not yet answered on top. */
export function useStoredLinks(): HeldLinks {
  const { value, refresh } = useLive<Links>("time-machine", "show");
  const { execute } = useAction({ flowKind: "time-machine", action: "link", result: true });
  const [answered, setAnswered] = useState<Links>();
  const [waiting, setWaiting] = useState<readonly LinkEdit[]>([]);
  const [problem, setProblem] = useState<string>();
  const line = useRef<Promise<void>>(Promise.resolve());
  // The newer of the last read and the last answer: a read that started before a change can land after it.
  const base = (answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value) ?? NO_LINKS;
  const shown = useMemo(() => waiting.reduce(tie, base), [base, waiting]);
  const link = useCallback(
    (edit: LinkEdit) => {
      setProblem(undefined);
      setWaiting((now) => [...now, edit]);
      line.current = line.current.then(async () => {
        try {
          const done = await execute(edit, newId("time-machine"));
          if (done.status !== "completed") throw new Error(done.error?.message ?? "Try again.");
          setAnswered(done.output as Links);
        } catch (error) {
          // It may have been stored and only the answer lost, so the next read decides.
          setProblem(`Teammates didn't confirm that link. ${errorText(error)}`);
          refresh();
        }
        setWaiting((now) => now.filter((one) => one !== edit));
      });
    },
    [execute, refresh],
  );
  return useMemo(() => ({ ...shown, link, problem }), [shown, link, problem]);
}
