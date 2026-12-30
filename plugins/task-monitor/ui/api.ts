/** What the screens read and do: the record, the conversations themselves, and a teammate's instructions and rules. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { createWorkforceClient, rosterView, workerSessionsViewRef } from "@flow-state-dev/workforce/browser";
import { errorText, newId, useLive, useRun, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { type Area, type Case, DAY, evidenceOf, ITEM_TYPES, line, observe, type State, type Timeline, timelineOf } from "./rules";

const SLUG = "task-monitor";
export const useShown = () => useLive<State>(SLUG, "show");
export const useActions = () => useRun(SLUG);

/** A teammate's name by its id. */
export function useNames() {
  const team = useTeam();
  return useCallback((id: string) => team?.find((one) => one.id === id)?.name ?? id.split(".").at(-1) ?? id, [team]);
}

const PAGE = 2_000;
export async function readTimeline(client: Client, sessionId: string): Promise<Timeline> {
  const items: unknown[] = [];
  for (let offset = 0; ; ) {
    const page = await client.sessions.state(sessionId, { includeItems: true, itemTypes: [...ITEM_TYPES], offset, limit: PAGE });
    items.push(...(page.items ?? []));
    if (page.pagination?.hasMore !== true || page.pagination.nextOffset <= offset) return timelineOf(items);
    offset = page.pagination.nextOffset;
  }
}

export interface Conversation {
  readonly id: string;
  readonly worker: string;
  readonly title: string;
  readonly at: number;
  /** The user closed it. Its problems still count, and it can still be reported on. */
  readonly closed: boolean;
}
/** The user's own conversations with the teammates that changed since `since`, newest first. The runs of their tasks aren't conversations. */
export async function conversationsSince(client: Client, since: number): Promise<Conversation[]> {
  const team = (await client.view(rosterView)).value as { id: string }[];
  const listed = await Promise.all(
    team.map(async ({ id }) => ((await client.view(workerSessionsViewRef(), { worker: id })).value as { id: string; title: string; updatedAt: number; closed: boolean }[]).map((one) => ({ id: one.id, worker: id, title: one.title === "Untitled" ? "" : one.title, at: one.updatedAt, closed: one.closed }))),
  );
  return listed.flat().filter((one) => one.at >= since).sort((a, b) => b.at - a.at);
}

/** How far back the first look goes. */
export const PAST_DAYS = 30;
/** A later look goes this far behind the last one: some problems only show with time. */
const AGAIN = 3 * DAY;
const AT_ONCE = 4;

export interface Look {
  readonly progress: { readonly done: number; readonly of: number } | undefined;
  readonly failed: string | undefined;
  readonly unread: number;
  readonly start: () => void;
}
/** Read past conversations into the record: all of the last month the first time, and what changed whenever the page opens after that. */
export function useLook(state: State | undefined, refresh: () => void): Look {
  const client = useClient();
  const run = useActions();
  const [progress, setProgress] = useState<Look["progress"]>();
  const [failed, setFailed] = useState<string>();
  const [unread, setUnread] = useState(0);
  const busy = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => void (live.current = false);
  }, []);
  const lookedAt = state?.lookedAt ?? 0;
  const start = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setFailed(undefined);
    setProgress({ done: 0, of: 0 });
    try {
      const now = Date.now();
      const due = await conversationsSince(client, lookedAt === 0 ? now - PAST_DAYS * DAY : lookedAt - AGAIN);
      const of = due.length;
      let [done, missed] = [0, 0];
      const seen: { sessionId: string; signals: unknown[]; filed: unknown[]; upTo: number }[] = [];
      const next = async (): Promise<void> => {
        const one = due.shift();
        if (one === undefined || !live.current) return;
        try {
          const { signals, filed, upTo } = observe(await readTimeline(client, one.id), { sessionId: one.id, worker: one.worker }, now);
          seen.push({ sessionId: one.id, signals: signals.slice(-200), filed: filed.slice(-200), upTo });
        } catch {
          missed += 1;
        }
        done += 1;
        if (live.current) setProgress({ done, of });
        return next();
      };
      await Promise.all(Array.from({ length: AT_ONCE }, next));
      if (!live.current) return;
      // A few conversations at a time keeps each save small.
      for (let at = 0; at === 0 || at < seen.length; at += 40) await run("record", { seen: seen.slice(at, at + 40), done: at + 40 >= seen.length });
      setUnread(missed);
      refresh();
    } catch (error) {
      if (live.current) setFailed(errorText(error));
    } finally {
      busy.current = false;
      if (live.current) setProgress(undefined);
    }
  }, [client, run, lookedAt, refresh]);
  const caught = useRef(false);
  useEffect(() => {
    if (lookedAt === 0 || caught.current) return;
    caught.current = true;
    void start();
  }, [lookedAt, start]);
  return { progress, failed, unread, start: () => void start() };
}

export interface About {
  /** An earlier look to do again. */
  readonly id?: string;
  readonly area: Area | "other";
  readonly note: string;
  readonly sessionId: string;
  readonly worker: string;
  readonly turn: string;
  readonly taskId: string;
  readonly title: string;
}
/** Look into one thing that went wrong. Resolves with the case's id once the investigator answered. */
export function useInvestigate() {
  const client = useClient();
  const run = useActions();
  return useCallback(
    async (about: About, started?: (id: string) => void): Promise<string> => {
      const timeline = await readTimeline(client, about.sessionId);
      const evidence = evidenceOf(timeline, about);
      if (evidence.length === 0) throw new Error("That conversation holds nothing to look at any more.");
      const team = createWorkforceClient(client);
      // A teammate that was let go has no instructions to read. The record is still worth a look.
      const [own, rules] = await Promise.all([team.instructions(about.worker).catch(() => undefined), team.standingRules(about.worker, { op: "read" }).catch(() => undefined)]);
      const instructions = [own?.instructions, own?.additionalInstructions, rules?.rules.length ? `Standing rules:\n${rules.rules.map((rule) => `${rule.number}. ${rule.text}`).join("\n")}` : ""].filter(Boolean).join("\n\n").slice(0, 40_000);
      const id = about.id ?? newId("look");
      started?.(id);
      await run("investigate", { ...about, id, title: line(about.title, 200) || "A conversation", note: about.note.slice(0, 1_000), evidence, instructions });
      return id;
    },
    [client, run],
  );
}

const ruleId = (one: Case) => `rule-${one.id}`;
/** Save a finding's rule for its teammate, through Workstation's own standing rules, or take it out again. */
export function useRule() {
  const client = useClient();
  const run = useActions();
  return useMemo(() => {
    const team = createWorkforceClient(client);
    const note = (one: Case, text: string, gone: boolean) => run("noteFix", { id: ruleId(one), caseId: one.id, area: one.area, worker: one.worker, text, gone });
    return {
      save: async (one: Case, text: string) => {
        const { version, rules } = await team.standingRules(one.worker, { op: "read" });
        if (!rules.some((rule) => rule.text === text)) await team.standingRules(one.worker, { op: "add", version, text });
        await note(one, text, false);
      },
      remove: async (one: Pick<Case, "id" | "area" | "worker">, text: string) => {
        const { version, rules } = await team.standingRules(one.worker, { op: "read" });
        const held = rules.find((rule) => rule.text === text);
        if (held !== undefined) await team.standingRules(one.worker, { op: "remove", version, number: held.number, current: held.text });
        await note(one as Case, text, true);
      },
    };
  }, [client, run]);
}

