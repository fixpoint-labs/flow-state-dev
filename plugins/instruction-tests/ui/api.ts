/** What the screens read and change: the plugin's own record, the team, and the teammate a tested change is put on. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { listed, modelName, sameModel } from "./models";
import { type Call, type Check, type Kept, LONGEST, type Outcome, ownOf, type Run, sameVersion, type Saved, type Version } from "./rules";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";

const FLOW = "instruction-tests";
const ROSTER = "workforce-roster";
/** The flow of teammates that answer from their instructions. Others hand theirs to a coding tool. */
const ANSWERS = "agent";

export interface Teammate {
  readonly id: string;
  readonly name: string;
  readonly flow: string;
  readonly standard: boolean;
  /** The model it was given, or `null` while it runs on the team's. */
  readonly model: string | null;
  readonly suggestions: readonly string[];
}
type Listed = { id: string; name: string | null; flow: string; standard: boolean; settings: { model?: unknown; suggestions?: unknown } };
type Context = { model: string; models: readonly { id: string; available: boolean }[] };
type Instructions = { instructions: string | null; additionalInstructions: string | null; fixed: boolean };

const named = (id: string) => {
  const words = id.slice(id.lastIndexOf(".") + 1).replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const teammates = (roster: readonly Listed[]): Teammate[] => {
  const own = roster.filter((one) => !one.standard);
  return roster
    .filter((one) => one.flow === ANSWERS && (!one.standard || !own.some((other) => other.id === one.id)))
    .map(({ id, name, flow, standard, settings }) => ({
      id,
      name: name ?? named(id),
      flow,
      standard,
      model: typeof settings.model === "string" && settings.model !== "" ? settings.model : null,
      suggestions: Array.isArray(settings.suggestions) ? settings.suggestions.filter((one) => typeof one === "string") : [],
    }));
};

/** The teammates whose instructions can be tested, live. */
export function useTeam() {
  const { value, failed, refresh } = useLive<Listed[]>(ROSTER, "roster");
  return { team: useMemo(() => (value === undefined ? undefined : teammates(value)), [value]), failed, refresh };
}
export function useKeptRecord() {
  const show = useLive<Kept>(FLOW, "show");
  return { kept: show.value, failed: show.failed, refresh: show.refresh };
}
/** One tested change with its answers. `null` once it was deleted. */
export function useTested(id: string) {
  const { value, failed, refresh } = useLive<{ run: Run | null }>(FLOW, "run", { id });
  return { run: value?.run, failed, refresh };
}

/** What `worker` is told and runs on now. */
export interface Live {
  readonly fixed: boolean;
  readonly version: Version;
}
const liveOf = (given: Instructions, own: string | null, teamModel: string): Live => ({ fixed: given.fixed, version: { core: given.instructions ?? "", added: given.additionalInstructions ?? "", model: own ?? teamModel, team: own === null } });
export function useLiveVersion(teammate: Teammate, teamModel: string) {
  const { value, failed, refresh } = useLive<Instructions>(ROSTER, "workerInstructions", { id: teammate.id });
  const own = teammate.model;
  return { live: useMemo(() => (value === undefined ? undefined : liveOf(value, own, teamModel)), [value, own, teamModel]), failed, refresh };
}
async function readLive(client: Client, worker: string): Promise<Live> {
  const read = async <T>(flow: string, view: string, input: object = {}) => (await client.view(viewRef(flow, view), input as never)).value as T;
  const [given, roster, context] = await Promise.all([read<Instructions>(ROSTER, "workerInstructions", { id: worker }), read<Listed[]>(ROSTER, "roster"), read<Context>("lab-context", "context")]);
  const found = teammates(roster).find((one) => one.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  return liveOf(given, found.model, context.model);
}

/** Each change resolves with nothing when it was made, or with why not in words. */
export type Done = Promise<string | undefined>;
export interface Actions {
  readonly save: (saved: Omit<Saved, "at">) => Done;
  readonly remove: (id: string) => Done;
  /** Start a test. Resolves once it has been taken, not once it is answered. */
  readonly test: (teammate: Teammate, live: Live, changed: Version) => Promise<{ readonly id?: string; readonly problem?: string }>;
  /** Finish a test, or with `more`, ask both versions a request more often. */
  readonly resume: (run: string, more?: string) => Done;
  readonly stop: (run: string) => Done;
  readonly call: (run: string, test: string, call: Call | null) => Done;
  readonly forget: (run: string) => Done;
  readonly drop: (run: Run) => Done;
  /** Put the tested change on its teammate, or take it back, as long as the teammate is as the result says. */
  readonly put: (run: Run, how: "applied" | "undone") => Done;
}
type Answered = { kept: Kept; refused?: string };

export function useActions(onDone: () => void): Actions {
  const client = usePageClient();
  const run = useRun(FLOW);
  const roster = useRun(ROSTER);
  return useMemo(() => {
    const says = async (action: string, input: Record<string, unknown>): Done => {
      try {
        return (await run<Answered>(action, input)).refused;
      } catch (error) {
        // It may have been kept and only the answer lost, so the next read decides.
        return `Teammates didn't confirm that. ${errorText(error)}`;
      } finally {
        onDone();
      }
    };
    const edit = (made: Record<string, unknown>) => says("edit", { edit: made });
    /** Send a long action, and wait only until its first change can be read or it was refused. */
    const begun = async (action: string, input: Record<string, unknown>, taken: () => Promise<boolean>): Done => {
      let ended: { why?: string } | undefined;
      void says(action, input).then((why) => (ended = { why }));
      for (let wait = 100; ended === undefined; wait = Math.min(wait * 1.5, 1_000)) {
        await new Promise((done) => setTimeout(done, wait));
        if (ended === undefined && (await taken().catch(() => false))) break;
      }
      onDone();
      return ended?.why;
    };
    const readRun = async (id: string) => ((await client.view(viewRef(FLOW, "run"), { id } as never)).value as { run: Run | null }).run;
    return {
      save: (saved) => edit({ do: "save", saved }),
      remove: (id) => edit({ do: "remove", id }),
      test: async (teammate, live, changed) => {
        const id = newId("run");
        const problem = await begun("test", { id, worker: teammate.id, name: teammate.name, fixed: live.fixed, now: live.version, changed }, async () => (await readRun(id)) !== null);
        return problem === undefined ? { id } : { problem };
      },
      resume: async (id, more) => {
        const [before, team] = await Promise.all([readRun(id), client.view(viewRef("lab-context", "context"), {} as never)]).catch(() => [undefined, undefined]);
        const turn = before?.turn;
        // The rest would come from another model than the answers already there.
        const was = [before?.now, before?.changed].find((one) => one?.team === true)?.model;
        const is = (team?.value as Context | undefined)?.model;
        if (was !== undefined && is !== undefined && was !== is) return `This test ran on ${modelName(was)}, and your team is on ${modelName(is)} now. Test the change again.`;
        return begun("resume", { run: id, more }, async () => (await readRun(id))?.turn !== turn);
      },
      stop: (id) => edit({ do: "stop", run: id }),
      call: (id, test, call) => edit({ do: "call", run: id, test, call }),
      forget: (id) => edit({ do: "forget", run: id }),
      drop: ({ id }) => edit({ do: "outcome", run: id, outcome: "dropped" satisfies Outcome }),
      put: async (tested, how) => {
        const [from, to] = how === "applied" ? [tested.now, tested.changed] : [tested.changed, tested.now];
        try {
          const live = await readLive(client, tested.worker);
          if (!sameVersion(live.version, from)) return how === "applied" ? `${tested.name} was changed since this test, so nothing was applied. Test the change again.` : `${tested.name} was changed since, so nothing was put back.`;
          const words = ownOf(to, tested.fixed).trim() === "" ? null : ownOf(to, tested.fixed);
          const input = {
            id: tested.worker,
            ...(ownOf(from, tested.fixed).trim() === ownOf(to, tested.fixed).trim() ? {} : tested.fixed ? { additionalInstructions: words } : { instructions: words }),
            ...(from.model === to.model ? {} : { settingsPatch: { model: to.model } }),
          };
          await roster("edit", input).catch(async (error: unknown) => {
            // It may have been made and only the answer lost.
            if (!sameVersion((await readLive(client, tested.worker)).version, to)) throw error;
          });
        } catch (error) {
          return `${tested.name} may not have been changed. ${errorText(error)}`;
        }
        return edit({ do: "outcome", run: tested.id, outcome: how });
      },
    };
  }, [client, run, roster, onDone]);
}

/** The team's model, and the models a test can compare. */
export function useModels() {
  const { value, failed, refresh } = useLive<Context>("lab-context", "context");
  return {
    teamModel: value?.model,
    models: useMemo(() => (value?.models ?? []).filter((one) => one.available && listed(one.id) !== undefined).map((one) => one.id), [value]),
    failed,
    refresh,
  };
}

/** Finished work of a teammate, to start a request from. */
export function useFinished(worker: string): readonly { readonly title: string; readonly words: string }[] {
  const { value } = useLive<{ tasks: { title: string; goal: string | null; status: string; assignee: string | null; completedAt: number | null }[] }>(ROSTER, "inbox", { done: true });
  return useMemo(
    () =>
      (value?.tasks ?? [])
        .filter((one) => one.assignee === worker && one.status === "done")
        .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
        .map((one) => ({ title: one.title, words: one.goal ?? one.title }))
        .filter((one, at, all) => one.words.length <= LONGEST.request && all.findIndex((other) => other.words === one.words) === at)
        .slice(0, 4),
    [value, worker],
  );
}

// ---- A reply, as a request

/** A reply to save as a test, as the button under it hands it to the page. */
export interface ReplyRef {
  readonly worker: string;
  readonly session: string;
  readonly reply: string;
}
export const replyItem = ({ worker, session, reply }: ReplyRef): string => ["reply", worker, session, reply].map(encodeURIComponent).join("/");
export function replyRef(item: string | undefined): ReplyRef | undefined {
  let parts: string[];
  try {
    parts = (item ?? "").split("/").map(decodeURIComponent);
  } catch {
    return undefined; // An address typed or cut by hand.
  }
  const [what, worker, session, reply] = parts;
  return what === "reply" && worker && session && reply ? { worker, session, reply } : undefined;
}

type Item = { id: string; type: string; role?: string; status?: string; requestId: string; agentName?: string; content?: { text?: string }[]; blockName?: string; output?: unknown; toolCall?: { arguments?: string } };
const PAGE = 200;
const CUT = "\n[The rest was left out.]";
const textOf = (item: Item) => (item.content ?? []).map((part) => part.text ?? "").join("");
const short = (text: string, most: number) => (text.length <= most ? text : text.slice(0, most - CUT.length) + CUT);
/** A tool's answer as text: the text it read when it says so, or all of it. */
function readBy(item: Item): string {
  const { output } = item;
  if (typeof output === "string") return output;
  const content = (output as { content?: unknown } | null)?.content;
  return typeof content === "string" ? content : JSON.stringify(output ?? null, null, 1);
}
export interface FromReply {
  readonly request: string;
  readonly material: string;
  readonly text: string;
}
/** What a reply answered, and what the teammate had to go on: the talk before it, and what its tools read for it. */
export async function readReply(client: Client, { session, reply }: ReplyRef, name: string): Promise<FromReply> {
  const page = (offset: number, limit: number) => client.sessions.state(session, { includeItems: true, itemTypes: ["message", "tool_output"], offset, limit } as never);
  let from = (await page(0, 1)).pagination?.total ?? 0;
  let items: Item[] = [];
  // From the end back: the reply is usually among the last. One more page, for what came before it.
  for (let found = false; from > 0; ) {
    const start = Math.max(0, from - PAGE);
    items = [...(((await page(start, from - start)).items ?? []) as unknown as Item[]), ...items];
    from = start;
    if (found) break;
    found = items.some((one) => one.id === reply);
  }
  const at = items.findIndex((one) => one.id === reply);
  if (at === -1) throw new Error("That reply isn't in the conversation any more.");
  const turn = items[at]!.requestId;
  const mine = (one: Item) => one.type === "message" && one.role === "user" && one.agentName === undefined;
  const asking = items.find((one) => one.requestId === turn && mine(one));
  const first = items.findIndex((one) => one.requestId === turn);
  const before = items
    .slice(0, first)
    .filter((one) => mine(one) || (one.type === "message" && one.role === "assistant"))
    .slice(-6)
    .map((one) => `${mine(one) ? "User" : name}: ${short(textOf(one), 1_500)}`);
  const reads = items.filter((one) => one.requestId === turn && one.type === "tool_output" && one.status === "completed").map((one) => `${one.blockName} ${one.toolCall?.arguments ?? ""}\n${short(readBy(one), 8_000)}`);
  const parts = [...(before.length === 0 ? [] : [`Earlier in the conversation\n\n${before.join("\n\n")}`]), ...reads.map((one) => `What ${name} read with ${one}`)];
  return { request: asking === undefined ? "" : short(textOf(asking), LONGEST.request), material: short(parts.join("\n\n---\n\n"), LONGEST.material), text: textOf(items[at]!) };
}

// ---- Half-written work

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const parsed = <T>(raw: string | null): T | undefined => {
  try {
    return (JSON.parse(raw ?? "null") as T | null) ?? undefined;
  } catch {
    return undefined;
  }
};
const drafts = new Set<() => void>();
const watchDrafts = (changed: () => void) => {
  drafts.add(changed);
  // Written in another window.
  window.addEventListener("storage", changed);
  return () => {
    drafts.delete(changed);
    window.removeEventListener("storage", changed);
  };
};
/** What is kept under `key` at this moment, for work that finishes after the user typed on. */
export const readDraft = <T>(key: string): T | undefined => parsed<T>(stored(key));
export function writeDraft<T>(key: string, value: T | undefined): void {
  if (value === undefined) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  for (const changed of drafts) changed();
}
/** A value kept in this browser under `key`, so leaving the page doesn't lose it. `undefined` clears it. There is one copy, whoever reads it: two would write over each other. */
export function useDraft<T>(key: string): [T | undefined, (value: T | undefined) => void] {
  const raw = useSyncExternalStore(watchDrafts, () => stored(key));
  return [useMemo(() => parsed<T>(raw), [raw]), useCallback((value: T | undefined) => writeDraft(key, value), [key])];
}
/** A change being written. `base` is what the teammate had when it was started. */
export interface Draft {
  readonly words: string;
  /** Only once the user picks one, so a teammate moved to another model meanwhile isn't moved back. */
  readonly model?: string;
  readonly base: string;
}
export const draftKey = (user: string, worker: string) => `instruction-tests.change.${user}.${worker}`;
export const useUser = () => usePageClient().userId;
export interface RequestDraft {
  readonly request: string;
  readonly material: string;
  readonly checks: readonly Check[];
  /** The saved request it was started from, as `savedWords` gives it. */
  readonly base?: string;
}
export const savedWords = ({ request, material, checks }: Pick<Saved, "request" | "material" | "checks">): string => JSON.stringify([request, material, checks.map((one) => [one.kind, one.words, one.count])]);

/** The time, read again every few seconds while `on`: a test that was cut off changes nothing that would draw it again. */
export function useClock(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}
export { sameModel, usePageClient };
