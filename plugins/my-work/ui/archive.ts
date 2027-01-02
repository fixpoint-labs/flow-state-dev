/** The past month as History shows it, put together from what your conversations recorded. It is read when History is opened, and kept in the browser only. */
import { useCallback, useMemo } from "react";
import type { Client } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/workstation/plugin-ui";
import { boardOf, teamOf } from "./api";
import { type History, historyOf, MONTH, recordOfRow, type Records, recordsOf, recordsOfOpen } from "./past";
import { remember, remembered } from "./remember";
import { perClient, type Source, source, useSource } from "./store";

/** `began`: when the read started, so it can be told whether something moved during it or since. `status`: of its latest turn then. */
type Kept = { readonly updatedAt: number; readonly began: number; readonly status: string | undefined; readonly records: Records };
/** How long after the last known change of a conversation a read may still have missed a part of it. */
const SETTLES = 5_000;
/** A message from another teammate can add to a conversation and move none of its times, so even a settled one is read again after this. */
const HOLDS = 5 * 60_000;
/** How soon a conversation that keeps changing is read again, at most. */
const AGAIN = 3_000;
/** How often it looks for what no task tells of. */
const LOOKS = 15_000;
const PAGE = 2_000;
const AT_ONCE = 4;
const KEEP = "archive";

/** Undefined when `left` says so between two pages. */
async function readConversation(client: Client, id: string, mine: boolean, left: () => boolean): Promise<Records | undefined> {
  const items: unknown[] = [];
  const itemTypes = ["data", "suspension", "suspension_resume", ...(mine ? ["message"] : [])];
  for (let offset = 0; ; ) {
    const page = await client.sessions.state(id, { includeItems: true, itemTypes, offset, limit: PAGE });
    items.push(...(page.items ?? []));
    if (page.pagination?.hasMore !== true || page.pagination.nextOffset <= offset) return recordsOf(id, items, mine);
    if (left()) return undefined;
    offset = page.pagination.nextOffset;
  }
}

/** The conversations and task runs that changed since `since`, newest first. Undefined when `left` says so between two pages. */
async function changedSince(client: Client, since: number, left: () => boolean) {
  const found: Awaited<ReturnType<Client["sessions"]["list"]>> = [];
  for (let offset = 0; offset < 5_000; offset += 200) {
    const page = await client.sessions.list({ include: ["dispatch-runs", "status"], limit: 200, offset });
    found.push(...page.filter((session) => session.updatedAt >= since));
    // Newest first, so an older one ends it. A page can be short without being the last.
    if (page.length === 0 || page.some((session) => session.updatedAt < since)) break;
    if (left()) return undefined;
  }
  return found;
}

interface Archive {
  /** Undefined until every conversation was read once. */
  readonly records?: readonly Records[];
  /** How far the first read is. */
  readonly progress?: { readonly done: number; readonly of: number };
  /** How many conversations couldn't be read. */
  readonly unread: number;
}

const archiveOf = (client: Client): Source<Archive> =>
  perClient(client, "archive", () => {
    /** What was read of each conversation. It outlives a long rest, so only what changed is read again. */
    const before = remembered(client, KEEP);
    const kept = new Map<string, Kept>(before && (JSON.parse(before.text) as [string, Kept][]));
    const shown = (): Archive => (kept.size === 0 && before === undefined ? { unread: 0 } : { records: [...kept.values()].map((one) => one.records), unread: 0 });
    return source<Archive>((put) => {
      const [board, team] = [boardOf(client), teamOf(client)];
      let now = shown();
      let away = false;
      /** Something in `kept` isn't on the page yet. A read that was left partway can leave it so. */
      let fresh = false;
      let running: "no" | "yes" | "again" = "no";
      let soon: ReturnType<typeof setTimeout> | undefined;
      let every: ReturnType<typeof setInterval> | undefined;
      let offs: (() => void)[] = [];
      const show = (next: Archive) => {
        now = next;
        if (next.records !== undefined) {
          fresh = false;
          remember(client, KEEP, () => JSON.stringify([...kept]));
        }
        put({ value: next, failed: undefined, current: true });
      };

      const once = async (kinds: ReadonlySet<string>) => {
        // A plugin's own actions run in sessions too; only the team's conversations and what they started hold work.
        const changed = await changedSince(client, Date.now() - MONTH, () => away);
        if (changed === undefined) return;
        const all = changed.filter((session) => kinds.has(session.flowKind) || session.parentSessionId != null);
        const ids = new Set(all.map((session) => session.id));
        for (const id of kept.keys()) if (!ids.has(id)) fresh = kept.delete(id);
        // A conversation's own time moves when a turn starts, not with each thing the turn records. Its tasks tell the rest.
        const moved = new Map<string, number>();
        for (const task of board.get().value?.tasks ?? []) for (const id of [task.ownerSessionId, task.run?.sessionId]) if (id != null) moved.set(id, Math.max(moved.get(id) ?? 0, task.updatedAt ?? 0));
        let unsettled = false;
        const stale = all.filter((session) => {
          const last = kept.get(session.id);
          if (last === undefined) return true;
          const settled = last.status !== "in_progress" && last.status === session.requestStatus && last.updatedAt === session.updatedAt && Date.now() - last.began < HOLDS && last.began > Math.max(session.updatedAt, moved.get(session.id) ?? 0) + SETTLES;
          // One that keeps changing is read again only now and then: a long one is a lot to read.
          const rested = Date.now() - last.began > AGAIN;
          // It moved right after it was read, and nothing else may come to have it read again.
          if (!settled && !rested && session.requestStatus !== "in_progress") unsettled = true;
          return !settled && rested;
        });
        const of = stale.length;
        let [done, unread, left] = [0, 0, false];
        const next = async (): Promise<void> => {
          left ||= away;
          const session = left ? undefined : stale.shift();
          if (session === undefined) return;
          const began = Date.now();
          try {
            const records = await readConversation(client, session.id, session.parentSessionId == null, () => (left ||= away));
            if (records === undefined) return;
            kept.set(session.id, { updatedAt: session.updatedAt, began, status: session.requestStatus, records });
            fresh = true;
          } catch {
            unread += 1;
          }
          done += 1;
          if (now.records === undefined) show({ unread: 0, progress: { done, of } });
          return next();
        };
        await Promise.all(Array.from({ length: AT_ONCE }, next));
        // The page was left partway. What was read is kept, and the rest is read on coming back.
        if (left) return;
        if (fresh || now.records === undefined || now.unread !== unread) show({ records: [...kept.values()].map((one) => one.records), unread });
        else put({ failed: undefined, current: true });
        clearTimeout(soon);
        if (unsettled && !away) soon = setTimeout(() => void read(), AGAIN);
      };
      const read = async () => {
        const flows = team.get().value;
        if (flows === undefined || board.get().value === undefined || away) return;
        if (running !== "no") return void (running = "again");
        do {
          running = "yes";
          try {
            await once(new Set(flows.map((one) => one.flow)));
          } catch (error) {
            put({ failed: errorText(error) });
          }
        } while ((running as string) === "again" && !away);
        running = "no";
      };

      const start = () => {
        let last = board.get().value;
        offs = [
          board.subscribe(() => {
            if (board.get().value === last) return;
            last = board.get().value;
            void read();
          }),
          team.subscribe(() => void (now.records === undefined && read())),
        ];
        every = setInterval(() => void read(), LOOKS);
        void read();
      };
      const stop = () => {
        for (const off of offs) off();
        clearInterval(every);
        clearTimeout(soon);
      };
      start();
      return {
        wake: () => {
          away = false;
          start();
        },
        rest: () => {
          away = true;
          stop();
        },
        refresh: () => void read(),
        close: () => {
          away = true;
          stop();
        },
      };
    }, before && { value: shown(), at: before.at });
  });

export interface Past {
  /** Undefined until everything was read once. */
  readonly history: History | undefined;
  readonly progress: Archive["progress"];
  readonly unread: number;
  /** False while this is what it showed last, and the newest is still being read. */
  readonly current: boolean;
  /** Why nothing, or nothing newer, can be shown. */
  readonly failed: string | undefined;
  readonly refresh: () => void;
}
export function usePast(): Past {
  const client = useClient();
  const archive = archiveOf(client);
  const board = boardOf(client);
  const read = useSource(archive);
  const { value: rows, failed, current } = useSource(board);
  const records = read.value?.records;
  const history = useMemo(() => {
    if (records === undefined || rows === undefined) return undefined;
    const owners = new Map(rows.tasks.filter((task) => task.owner.startsWith("@")).map((task) => [task.ownerSessionId, task.owner.slice(1)]));
    const named = records.map((one) => {
      const who = owners.get(one.sessionId);
      return who === undefined ? one : { ...one, who };
    });
    // The views answer more of each task than the list of work declares.
    return historyOf([...recordsOfOpen(rows.items as unknown as Record<string, unknown>[]), ...named, ...rows.tasks.map((task) => recordOfRow(task as unknown as Record<string, unknown>))]);
  }, [records, rows]);
  const refresh = useCallback(() => {
    board.refresh();
    archive.refresh();
  }, [board, archive]);
  return { history, progress: read.value?.progress, unread: read.value?.unread ?? 0, current: current && read.current, failed: failed ?? read.failed, refresh };
}
