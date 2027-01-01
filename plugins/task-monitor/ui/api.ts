/** What the screens read and do: the record, the conversations themselves, and a teammate's instructions and rules. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { createWorkforceClient, rosterView, workerSessionsViewRef } from "@flow-state-dev/workforce/browser";
import { errorText, messageTeammate, newId, useLive, useRun, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { ANALYST, type Area, type Case, DAY, evidenceOf, type Handed, ITEM_TYPES, line, linesOf, observe, type State, type Timeline, timelineOf } from "./rules";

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
      // The analyst's own conversation is about other ones.
      const all = (await conversationsSince(client, 0)).filter((one) => one.worker !== ANALYST);
      const since = lookedAt === 0 ? now - PAST_DAYS * DAY : lookedAt - AGAIN;
      const due = all.filter((one) => one.at >= since);
      const of = due.length;
      let [done, missed] = [0, 0];
      const seen: { sessionId: string; signals: unknown[]; filed: unknown[]; upTo: number; worker: string; title: string; lines: unknown[] }[] = [];
      const next = async (): Promise<void> => {
        const one = due.shift();
        if (one === undefined || !live.current) return;
        try {
          const timeline = await readTimeline(client, one.id);
          const { signals, filed, upTo } = observe(timeline, { sessionId: one.id, worker: one.worker }, now);
          seen.push({ sessionId: one.id, signals: signals.slice(-200), filed: filed.slice(-200), upTo, worker: one.worker, title: line(one.title, 200), lines: linesOf(timeline) });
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
      for (let at = 0; at === 0 || at < seen.length; at += 10) {
        const done = at + 10 >= seen.length;
        await run("record", { seen: seen.slice(at, at + 10), ...(done ? { there: all.map((one) => one.id) } : {}), done });
      }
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


// --- Handing a finding on ---------------------------------------------------------------------

const idsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
export interface Taker {
  readonly id: string;
  readonly name: string;
}
/** The coders that are ready here, the one Chief of Staff prefers first. Undefined until that is known. */
export function useCoders(): readonly Taker[] | undefined {
  const { value: context } = useLive<{ coding: { on: boolean } }>("lab-context", "context");
  const on = context?.coding.on === true;
  const { value: agents } = useLive<{ harness: string; ready: boolean }[]>("harnesses", "readiness", {}, { enabled: on });
  const team = useTeam();
  return useMemo(() => {
    if (context === undefined || (on && (agents === undefined || team === undefined))) return undefined;
    if (!on) return [];
    const preferred = team!.find((one) => one.id === "teammates.chief-of-staff")?.settings.preferredCoder;
    return team!
      .filter(({ flow, settings }) => flow === "coder" && agents!.some((agent) => agent.harness === settings.harness && agent.ready))
      .map(({ id, name }) => ({ id, name: name ?? id }))
      .sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
  }, [context, on, agents, team]);
}

/** A tool that makes an issue, whatever the service calls it: CreateIssue, create_issue, save-issue. */
const MAKES_ISSUES = /^(create|save|add|new|open)[_-]?issue$/i;
type Adds = Record<string, { kind: string; key: string; title: string }[]>;
/**
 * The teammate to ask for an issue, when a connector that can make one is installed, connected and
 * hasn't that turned off. It is the teammate of the connector's own plugin: no service is named here.
 */
export function useIssueKeeper(): (Taker & { readonly service: string }) | undefined {
  const client = useClient();
  const team = useTeam();
  const { value: adds } = useLive<Adds>("plugin-adds", "adds", {}, { every: 30_000 });
  const found = useMemo(
    () =>
      Object.entries(adds ?? {}).flatMap(([plugin, added]) =>
        added.filter((one) => one.kind === "connector").flatMap(({ key, title }) => {
          const keeper = team?.find((one) => one.id.startsWith(`${key}.`) || one.id.startsWith(`${plugin}.`));
          return keeper === undefined ? [] : [{ key, service: title, id: keeper.id, name: keeper.name ?? keeper.id }];
        }),
      ),
    [adds, team],
  );
  const [keeper, setKeeper] = useState<Taker & { service: string }>();
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      let soon = false;
      let keeper: (Taker & { service: string }) | undefined;
      for (const { key, ...one } of found) {
        const read = await client.view(viewRef("connectors", "show"), { connector: key } as never).catch(() => undefined);
        const shown = read?.value as { status: string; tools: { name: string; permission: string }[] } | undefined;
        if (shown?.status === "connected" && shown.tools.some((tool) => MAKES_ISSUES.test(tool.name) && tool.permission !== "off")) {
          keeper = one;
          break;
        }
        // The first question is what makes it connect.
        soon ||= shown?.status === "connecting";
      }
      if (!live) return;
      setKeeper(keeper);
      timer = setTimeout(() => void ask(), soon ? 1_500 : 30_000);
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, found]);
  return keeper;
}

/** File the task the user pressed for, in the analyst's conversation, so that is where they hear how it ended. */
export function useHand() {
  const client = useClient();
  const run = useActions();
  return useCallback(
    async (one: Case, kind: Handed["kind"], to: Taker): Promise<void> => {
      const { refused, ...task } = await run<{ title: string; goal: string; refused?: string }>("hand", { id: one.id, kind });
      if (refused !== undefined) throw new Error(refused);
      const { id: sessionId, flowKind } = await createWorkforceClient(client).ensureWorkerSession({ worker: ANALYST });
      const done = await (await client.flow(flowKind).send("createTask_tasks", { assignee: to.id, ...task, ...(kind === "fix" ? { input: { landOn: "local-branch" } } : {}) }, { sessionId })).result({ pollMs: 200 });
      const filed = done.output as { ok?: boolean; taskId?: string; error?: string } | undefined;
      if (done.status !== "completed" || filed?.ok !== true || filed.taskId === undefined) throw new Error(`${to.name} didn’t get it. ${done.error?.message ?? filed?.error ?? ""}`.trim());
      await run("handed", { id: one.id, kind, to: to.id, sessionId, taskId: filed.taskId });
    },
    [client, run],
  );
}
/** Have the analyst look into a finding. The message holds only its key, and no words from a conversation. */
export function useAnalyst() {
  const client = useClient();
  return useCallback((one: Case) => messageTeammate(client, ANALYST, `Look into [task-monitor:${one.id}] properly: find the cause, in the app’s code if it is there, and recommend what to change.`), [client]);
}
