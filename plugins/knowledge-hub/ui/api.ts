/** The hub as its screens read and change it, and how a piece of work becomes a teammate's task. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { viewRef, type Client } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { errorText, newId, useLive, useRun, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import type { Capture, Chart, Desk, Head, Mate, Note, Work } from "./rules";

export const PAGE = "knowledge-hub";
export const LIBRARIAN = "knowledge-hub.librarian";
export interface Hub {
  readonly desk: Omit<Desk, "team">;
  readonly team: readonly Mate[];
  readonly filing: boolean;
  /** What every teammate is told of the hub, or "". */
  readonly overview: string;
  /** How many more exchanges may be looked at today. */
  readonly left: number;
  /** Exchanges heard and not looked at yet. */
  readonly heard: number;
  /** Whether no model answered when some of those were looked at. */
  readonly unheard: boolean;
  readonly drawing: boolean;
  /** Pairs of notes that look like one. */
  readonly twins: number;
  readonly waiting: readonly Capture[];
  readonly waits: number;
  readonly aside: readonly Capture[];
  readonly notes: readonly Head[];
  readonly sample: boolean;
}
export const useHub = () => useLive<Hub>(PAGE, "show");
export const useNote = (id: string) => useLive<{ note: Note | null; sources: readonly Capture[]; related: readonly { id: string; why: string }[] }>(PAGE, "note", { id });
export const useChart = () => useLive<Omit<Chart, "placed" | "apart" | "drawing">>(PAGE, "map");
/** Which replies were kept, by the capture each became, with the notes it went into. */
export const useKept = () => useLive<{ replies: Record<string, readonly string[]> }>(PAGE, "kept");

/** What every part of the page shares. */
export interface HubContext {
  readonly hub: Hub;
  /** Whether `hub` was read since the page opened. Until then it is the last one shown. */
  readonly answered: boolean;
  /** Run an action. A refusal or a failure shows on the page; answers whether it held. */
  readonly act: (action: string, input?: Record<string, unknown>) => Promise<boolean>;
  readonly busy: boolean;
  /** Show a place of the page: `inbox`, `map`, `work`, `aside`, `notes`, `more`, `new`, or a note's id. */
  readonly go: (item: string) => void;
  readonly tell: (words: string) => void;
}
export const HubPage = createContext<HubContext | null>(null);
export const useHubPage = (): HubContext => useContext(HubPage)!;

export interface Said {
  readonly words: string;
  readonly failed?: boolean;
}
export function useActs(refresh: () => void) {
  const run = useRun(PAGE);
  const [said, tell] = useState<Said>();
  const [running, setRunning] = useState(0);
  const act = useCallback(
    async (action: string, input: Record<string, unknown> = {}): Promise<boolean> => {
      setRunning((n) => n + 1);
      try {
        const { refused } = await run<{ refused?: string }>(action, input);
        tell(refused === undefined ? undefined : { words: refused, failed: true });
        return refused === undefined;
      } catch (error) {
        tell({ words: errorText(error), failed: true });
        return false;
      } finally {
        refresh();
        setRunning((n) => n - 1);
      }
    },
    [run, refresh],
  );
  return { act, busy: running > 0, said, tell };
}

/** File everything that waits, a batch at a time. Resolves with what kept it from going on, if anything did. */
export function useFile() {
  const run = useRun(PAGE);
  return useCallback(async (): Promise<string | undefined> => {
    for (;;) {
      const { filed, left, refused } = await run<{ filed: number; left: number; refused?: string }>("file", { by: "user" });
      if (refused !== undefined) return refused;
      if (filed === 0 || left === 0) return undefined;
    }
  }, [run]);
}

/** Put every new and changed note on the map, a few dozen at a time. Resolves with what kept it from going on, if anything did. */
export function useDraw() {
  const run = useRun(PAGE);
  return useCallback(async (): Promise<string | undefined> => {
    for (;;) {
      const { left, refused } = await run<{ left: number; refused?: string }>("map", { by: "user" });
      if (refused !== undefined) return refused;
      if (left === 0) return undefined;
    }
  }, [run]);
}

/** Typing may pause this long, in milliseconds, before a search goes out. */
const PAUSE = 200;
/** What holds `words`, best first. Nothing while it looks. */
export function useFind(words: string): { readonly notes: readonly string[]; readonly captures: readonly Capture[] } | undefined {
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(words.trim()), PAUSE);
    return () => clearTimeout(timer);
  }, [words]);
  const { value } = useLive<{ notes: string[]; captures: Capture[] }>(PAGE, "find", { words: asked }, { enabled: asked !== "" });
  return asked === words.trim() ? value : undefined;
}

const DRAFTS = "knowledge-hub.draft.";
/** Something being written, kept in the browser until it is saved: opening another place must not cost it. */
export function useDraft<T>(about: string, start: T): readonly [T, (next: T) => void, () => void] {
  const [draft, setDraft] = useState<T>(() => {
    try {
      return (JSON.parse(localStorage.getItem(DRAFTS + about) ?? "null") as T | null) ?? start;
    } catch {
      return start;
    }
  });
  const set = useCallback(
    (next: T) => {
      setDraft(next);
      localStorage.setItem(DRAFTS + about, JSON.stringify(next));
    },
    [about],
  );
  return [draft, set, useCallback(() => localStorage.removeItem(DRAFTS + about), [about])];
}
export const hasDraft = (about: string): boolean => localStorage.getItem(DRAFTS + about) !== null;

// --- The team ----------------------------------------------------------------------------------

const LEAD = "teammates.chief-of-staff";
/** Teammates a piece of work can go to. A coder's task ends in a branch, which is filed in its own place. */
export function useHands(): readonly Mate[] | undefined {
  const team = useTeam();
  return useMemo(
    () =>
      team
        ?.filter((one) => one.flow !== "coder" && one.id !== LEAD && one.id !== LIBRARIAN)
        .map((one) => ({ id: one.id.slice(0, 200), name: (one.name ?? one.id.split(".").at(-1)!).slice(0, 200), description: (one.description ?? "").slice(0, 1_000) }))
        .slice(0, 200),
    [team],
  );
}
/** Filing suggests who fits from the team it knows, so tell it when that changed. */
export function useKnowTeam(known: readonly Mate[] | undefined): void {
  const run = useRun(PAGE);
  const team = useHands();
  const sent = useRef("");
  useEffect(() => {
    if (known === undefined || team === undefined) return;
    const now = JSON.stringify(team);
    if (now === JSON.stringify(known.map(({ id, name, description }) => ({ id, name, description }))) || now === sent.current) return;
    sent.current = now;
    run("edit", { do: "knowTeam", team }).catch(() => (sent.current = ""));
  }, [known, team, run]);
}

/** All the lead's conversation behind a task may do is hold it. */
const QUIET = ["askSession", "askUser", "createTask", "tell", "updateTask"];
/** A conversation of its own to hold one task for `who`. */
async function holder(client: Client, who: string) {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as { id: string; flow: string }[];
  const lead = roster.find((one) => one.id === LEAD);
  if (lead === undefined) throw new Error("Chief of Staff isn’t on your team any more, and holds the tasks.");
  if (!roster.some((one) => one.id === who)) throw new Error("That teammate isn’t on your team any more.");
  const { id } = await client.flow(lead.flow).createSession({ state: { workerId: LEAD, disabledTools: QUIET } });
  return { flow: lead.flow, session: id };
}
async function fileTask(client: Client, { flow, session }: { flow: string; session: string }, work: Pick<Work, "title" | "goal">, who: string): Promise<string> {
  const sent = await client.flow(flow).send("createTask_tasks", { title: work.title, goal: work.goal, assignee: who, resultTo: "conversation" }, { sessionId: session, requestId: newId("hub") });
  const done = await sent.result({ pollMs: 150 });
  const output = (done.output ?? {}) as { ok?: boolean; error?: string; taskId?: string };
  if (done.status !== "completed" || output.ok === false || output.taskId === undefined) throw new Error((done.error?.message ?? output.error ?? "Workstation didn’t take the task. Try again.").replace(/^[a-z_]+: /, ""));
  return output.taskId;
}
/** Give a piece of work to a teammate, as an ordinary task. @throws In words. */
export function useHandOver() {
  const client = useClient();
  const run = useRun(PAGE);
  return useCallback(
    async (work: Work, who: string) => {
      const held = await holder(client, who);
      // Before the task is filed, so that its result finds the work however soon it comes.
      const { refused } = await run<{ refused?: string }>("edit", { do: "handWork", id: work.id, who, session: held.session });
      if (refused !== undefined) throw new Error(refused);
      let taskId: string;
      try {
        taskId = await fileTask(client, held, work, who);
      } catch (error) {
        await run("edit", { do: "setWork", id: work.id, state: "open" });
        throw error;
      }
      await run("edit", { do: "handWork", id: work.id, who, session: held.session, taskId });
    },
    [client, run],
  );
}

// --- Other programs ----------------------------------------------------------------------------

export const endpoint = () => `${window.location.origin}/api/flows/${PAGE}/mcp`;
/** Whether this Workstation serves the hub's tools to other programs. Older ones don't. */
export function useServed(): boolean | undefined {
  const [served, setServed] = useState<boolean>();
  useEffect(() => {
    let current = true;
    fetch(endpoint(), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }).then(
      (answer) => current && setServed(answer.ok),
      () => current && setServed(false),
    );
    return () => {
      current = false;
    };
  }, []);
  return served;
}
export function useEverything() {
  const client = useClient();
  return useCallback(async () => ((await client.view(viewRef(PAGE, "everything"), {} as never)).value as { notes: Omit<Note, "past" | "confirmed">[] }).notes, [client]);
}

/** The places that aren't notes, with how much is in each. */
export const places = (hub: Hub): { readonly item: string; readonly name: string; readonly count: number }[] => [
  { item: "inbox", name: "Inbox", count: hub.waits },
  { item: "map", name: "Map", count: hub.twins },
  { item: "work", name: "To do", count: hub.desk.work.filter((one) => one.state === "open" || one.state === "failed").length },
  { item: "aside", name: "Set aside", count: hub.aside.length },
  { item: "more", name: "Settings", count: 0 },
];

// --- Words -------------------------------------------------------------------------------------

/** How long ago, in as few words as say it. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  if (minutes < 7 * 24 * 60) return `${Math.round(minutes / (24 * 60))} d ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
}
export const exactly = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);
/** Copy `text`. Answers whether it worked: a page served without HTTPS has no clipboard of its own. */
export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
