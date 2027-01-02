/** The plugin's data as its screens read and change it, and how they put work to Maker. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClientHttpError, createClient, viewRef } from "@flow-state-dev/client";
import { errorText, newId, useLive, useRun, useTeam, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient, useFlowContext, useView } from "@flow-state-dev/react";
import { createWorkforceClient, sessionTurnsViewRef, workerSessionsViewRef, type WorkforceClient } from "@flow-state-dev/workforce/browser";
import { NO_TALK, type Talk as Commented } from "./comments";
import type { FileContent } from "@flow-state-dev/core/items";
import { applyData, chunked, isCoder, LIMITS, oneLine, squash, type Artifact, type Data, type DataChange, type Listed, type Making, type Version } from "./rules";
import { modelBehind, type Template, type TemplateWords } from "./templates";

const FLOW = "artifacts";
export const MAKER = "artifacts.maker";

/** Every artifact in short, newest change first, and the conversations where something is still to be made. */
export function useList() {
  const { value, failed, refresh } = useLive<{ artifacts: readonly Listed[]; making: readonly Making[] }>(FLOW, "list");
  return { artifacts: value?.artifacts, making: value?.making, failed, refresh };
}

/** One artifact with its versions. `null` once it was deleted. With no `id`, nothing. */
export function useOne(id: string | undefined) {
  const { value, failed, refresh } = useLive<{ artifact: Artifact | null }>(FLOW, "one", { id: id ?? "" }, { enabled: id !== undefined });
  return { artifact: value?.artifact, failed, refresh };
}

/** The comments on a document and their answers. */
export function useTalk(id: string, enabled: boolean) {
  const { value, refresh } = useLive<Commented>(FLOW, "comments", { id }, { enabled });
  return { talk: value ?? NO_TALK, refresh };
}

/** The user's templates, newest first. They may be from before the screen opened until `answered`. */
export function useTemplates() {
  const { value, answered, failed, refresh } = useLive<{ templates: readonly Template[] }>(FLOW, "templates");
  return { templates: value?.templates, answered, failed, refresh };
}

/** The models that are turned on, and why one of them can't be used. */
export const useModels = () => useLive<{ models: readonly { id: string; available: boolean; reason?: string }[] }>("lab-context", "context").value?.models;

/** Has a model say what makes a version work: the first words of a template. */
export function useDraft() {
  const run = useRun(FLOW);
  return useCallback((id: string, version: number) => run<Omit<TemplateWords, "model">>("draftTemplate", { id, version }), [run]);
}

/** What was found for versions that don't say it themselves, by their content's key. */
const madeWith = new Map<string, string>();
/** The model that made a version, or "" when nothing says. One saved before versions kept it is looked up in the conversation it came from. */
export function useMadeWith(id: string, version: Version): string | undefined {
  const client = useClient();
  const { key, model, session, reply, n } = version;
  const [, found] = useState(0);
  const known = model ?? (session === "" ? "" : madeWith.get(key));
  useEffect(() => {
    if (known !== undefined) return;
    let current = true;
    const keep = (name: string) => {
      madeWith.set(key, name);
      if (current) found((times) => times + 1);
    };
    client.sessions.state(session, { includeItems: true, itemTypes: ["message", "tool_output"] }).then(
      ({ items = [] }) => keep(modelBehind(items as never, { id, n, reply })),
      // The conversation was deleted.
      () => keep(""),
    );
    return () => {
      current = false;
    };
  }, [client, id, key, known, n, reply, session]);
  return known;
}

type Answer = { readonly ok: boolean; readonly said?: string; readonly id?: string; readonly version?: number; readonly message?: string };
/** Run an action; a refusal is thrown in its own words. */
export function useAct() {
  const run = useRun(FLOW);
  return useCallback(
    async (action: string, input: Record<string, unknown> = {}): Promise<Answer> => {
      const answer = await run<Answer>(action, input);
      if (!answer.ok) throw new Error(answer.said ?? "That didn’t work. Try again.");
      return answer;
    },
    [run],
  );
}

/** Content already read. A version never changes, so once is enough. The last few, since one can be large. */
const held = new Map<string, string>();
const HELD = 40;
/** One version's content. */
export function useContent(key: string) {
  const client = useClient();
  const [read, setRead] = useState<{ key: string; text?: string; failed?: string }>({ key: "" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (held.has(key)) return;
    let current = true;
    setRead({ key });
    client
      .view(viewRef(FLOW, "content"), { key } as never)
      .then(({ value }) => {
        const { text } = value as { text: string | null };
        if (text === null) throw new Error("This version isn’t kept any more.");
        held.set(key, text);
        if (held.size > HELD) held.delete(held.keys().next().value!);
        if (current) setRead({ key, text });
      })
      .catch((error: unknown) => current && setRead({ key, failed: errorText(error) }));
    return () => {
      current = false;
    };
  }, [client, key, tries]);
  const own = read.key === key ? read : undefined;
  return { text: held.get(key) ?? own?.text, failed: own?.failed, retry: () => setTries((n) => n + 1) };
}

/**
 * What the app of artifact `artifact` kept, read each time it opens: the page holds the changes it
 * makes itself, so a read is never wanted while it runs. Nothing is read for `undefined`.
 */
export function useKept(artifact: string | undefined) {
  const client = useClient();
  const [read, setRead] = useState<{ artifact: string; data?: Data; failed?: string }>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (artifact === undefined) return;
    let current = true;
    setRead(undefined);
    client.view(viewRef(FLOW, "data"), { artifact } as never).then(
      ({ value }) => current && setRead({ artifact, data: (value as { data: Data }).data }),
      (error: unknown) => current && setRead({ artifact, failed: errorText(error) }),
    );
    return () => {
      current = false;
    };
  }, [client, artifact, tries]);
  const own = read?.artifact === artifact ? read : undefined;
  return { data: own?.data, failed: own?.failed, retry: () => setTries((n) => n + 1) };
}

/** After a send, changes that come meanwhile wait this long, in milliseconds, and go together: the first change of a run goes at once, and a page that saves on every frame sends a few times a second. */
const GAP = 250;
/** The most characters one send holds when the page may be closing, where a browser lets requests that outlive it carry 64 KB between them. */
const CLOSING = 20_000;
/**
 * Keeps what the app of `artifact` changes: the first change at once, then what comes while that is
 * sent, as what it comes to; one send after another; and at once when the window is hidden or closed. `write` false for a copy to read, which keeps
 * nothing. `start` is what the app was given. `said` hears why a send was refused. `mirror` is what the
 * app holds now, for its next start.
 */
export function useKeeper(artifact: string | undefined, write: boolean, start: Data | undefined, said: (text: string) => void) {
  const act = useAct();
  // A page that is closing cancels a request in flight, unless it asks to be let finish: what was changed last is what the person did just before leaving.
  const { userId, baseUrl, apiPath, fetcher } = useFlowContext();
  const leaving = useMemo(
    () => (userId === undefined ? undefined : createClient({ userId, baseUrl: baseUrl ?? "", ...(apiPath === undefined ? {} : { apiPath }), fetcher: (input, init) => (fetcher ?? fetch)(input, { ...init, keepalive: true }) })),
    [userId, baseUrl, apiPath, fetcher],
  );
  const pending = useRef<DataChange[]>([]);
  const busy = useRef(false);
  const sends = useRef<Promise<unknown>>(Promise.resolve());
  const mirror = useRef<Data>(start ?? {});
  const tell = useRef(said);
  useEffect(() => {
    tell.current = said;
  });
  /** Send what waits. `closing`: the page may be going, so each send is one a closing page lets finish, and is not waited for. */
  const flush = useCallback(
    (closing = false) => {
      const batch = squash(pending.current);
      pending.current = [];
      if (artifact === undefined || batch.length === 0) return sends.current;
      if (closing && leaving !== undefined) {
        // Such a request carries 64 KB at most between all of them, so a long run goes in small parts. What the changes come to, in any order, is the same.
        for (const changes of chunked(batch, CLOSING)) {
          // One too large to be let finish is refused at once, and goes the ordinary way: it may still arrive.
          void leaving
            .flow(FLOW)
            .send("changeData", { artifact, changes }, { sessionId: newId(FLOW) })
            .catch(() => act("changeData", { artifact, changes }))
            .catch(() => undefined);
        }
        return sends.current;
      }
      for (const changes of chunked(batch)) {
        sends.current = sends.current.then(() => act("changeData", { artifact, changes })).catch((error: unknown) => tell.current(`What the app changed was not kept: ${errorText(error)}`));
      }
      return sends.current;
    },
    [act, artifact, leaving],
  );
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") void flush(true);
    };
    const closing = () => void flush(true);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", closing);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", closing);
      void flush();
    };
  }, [flush]);
  /** Send what waits unless a send is under way; then, after a short gap, what came meanwhile. */
  const pump = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    void flush().then(() =>
      setTimeout(() => {
        busy.current = false;
        if (pending.current.length > 0) pump();
      }, GAP),
    );
  }, [flush]);
  const keep = useCallback(
    (changes: readonly DataChange[]) => {
      if (!write || artifact === undefined) return;
      try {
        mirror.current = applyData(mirror.current, changes);
      } catch {
        // The box has its own count, so this is a change it wouldn't have let through.
        return;
      }
      pending.current.push(...changes);
      pump();
    },
    [artifact, pump, write],
  );
  /** Forget what the app kept, here and on the server. */
  const clear = useCallback(async () => {
    pending.current = [];
    await sends.current;
    await act("clearData", { artifact });
    mirror.current = {};
  }, [act, artifact]);
  return { keep, clear, mirror };
}

/** Typing may pause this long, in milliseconds, before a search goes out. */
const PAUSE = 250;
/** Where the words are found inside artifacts, as the text around them by artifact id. Nothing while it looks. */
function useSearch(words: string): Readonly<Record<string, string>> | undefined {
  const client = useClient();
  const [found, setFound] = useState<{ words: string; places: Record<string, string> }>();
  useEffect(() => {
    if (words === "") return;
    let current = true;
    const timer = setTimeout(
      () =>
        client.view(viewRef(FLOW, "search"), { words } as never).then(
          ({ value }) => current && setFound({ words, places: (value as { places: Record<string, string> }).places }),
          // The titles are searched on the page, so they still answer.
          () => current && setFound({ words, places: {} }),
        ),
      PAUSE,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, words]);
  return words === "" ? {} : found?.words === words ? found.places : undefined;
}

/** The artifacts whose title or content holds the words of `search`, and the text around those found inside. `searching` while more may come. */
export function useMatches(artifacts: readonly Listed[], search: string) {
  const words = search.trim();
  const places = useSearch(words);
  const titled = (one: Listed) => one.title.toLowerCase().includes(words.toLowerCase());
  const found = artifacts.filter((one) => titled(one) || places?.[one.id] !== undefined);
  return { found, searching: places === undefined, around: (one: Listed) => (titled(one) ? undefined : places?.[one.id]) };
}

const WORDS = "artifacts.words.";
/** What is being written about `about`, kept while the window is open: looking at something else must not cost a long request. */
export function useWords(about: string): readonly [string, (text: string) => void] {
  const [text, setText] = useState(() => sessionStorage.getItem(WORDS + about) ?? "");
  const set = useCallback(
    (next: string) => {
      setText(next);
      if (next === "") sessionStorage.removeItem(WORDS + about);
      else sessionStorage.setItem(WORDS + about, next);
    },
    [about],
  );
  return [text, set];
}

/** A teammate's name for its id; "You" for none. */
export function useNames(): (id: string) => string {
  const team = useTeam();
  return useCallback(
    (id) => {
      if (id === "") return "You";
      const last = id.split(".").at(-1)!;
      return team?.find((one) => one.id === id)?.name ?? last.charAt(0).toUpperCase() + last.slice(1).replace(/-/g, " ");
    },
    [team],
  );
}

// --- Conversations with Maker. Each artifact has one, an ordinary conversation of Workstation's with that teammate, so it goes on when the page closes and is in Sessions too.

/** Workstation's own way to its teammates: it opens a closed conversation again, and stops what was sent before the press. */
export function useWorkforce(): WorkforceClient {
  const client = useClient();
  return useMemo(() => createWorkforceClient(client), [client]);
}

/** Answers on their way, by conversation. The server sends the words as they come only to who asked, and that isn't always the conversation on screen. */
const arriving = new Map<string, Response>();
const heard = new Set<() => void>();
/** The newest answer that began in `session`, for its conversation to show as it is written. */
export function useArriving(session: string | undefined): Response | undefined {
  const [response, setResponse] = useState<Response>();
  useEffect(() => {
    if (session === undefined) return;
    const take = () => {
      const next = arriving.get(session);
      if (next === undefined) return;
      arriving.delete(session);
      setResponse(next);
    };
    take();
    heard.add(take);
    return () => void heard.delete(take);
  }, [session]);
  return response;
}
/** Sends `text` in a conversation with Maker. */
export function useSay() {
  const workforce = useWorkforce();
  return useCallback(
    async (session: string, text: string, files: readonly FileContent[] = []) => {
      arriving.set(session, await workforce.send(session, text, { stream: true, attachments: files }));
      for (const take of heard) take();
    },
    [workforce],
  );
}

/** What was chosen for something new, beside the words. */
export interface Chosen {
  readonly kind?: string;
  readonly template?: string;
  readonly own?: boolean;
}
/** Opens a conversation with Maker and sends the first words there: about `artifact`, or about something new. Resolves to the conversation. */
export function useStart() {
  const client = useClient();
  const workforce = useWorkforce();
  const say = useSay();
  const run = useRun(FLOW);
  const act = useAct();
  return useCallback(
    async (text: string, about?: { readonly id: string; readonly title: string }, chosen: Chosen = {}, files: readonly FileContent[] = []): Promise<string> => {
      const { id } = await workforce.startSession(MAKER);
      // Noted before anything is sent, so Maker's first turn knows what the conversation is about.
      const answer = await run<Answer & { session?: string }>("talk", { session: id, text: oneLine(text, LIMITS.title), ...(about === undefined ? chosen : { artifact: about.id }) });
      const session = answer.session;
      if (session !== id) await client.sessions.delete(id).catch(() => undefined);
      if (session === undefined) throw new Error(answer.said ?? "That didn’t work. Try again.");
      if (session === id) await client.sessions.updateMetadata(id, { title: about?.title ?? oneLine(text, LIMITS.title) }).catch(() => undefined);
      try {
        await say(session, text, files);
      } catch (error) {
        // Only when the server refused it: with no answer at all, Maker may be at work there.
        if (about === undefined && error instanceof ClientHttpError && error.status < 500) await act("dropTalk", { session }).catch(() => undefined);
        throw error;
      }
      return session;
    },
    [client, workforce, say, run, act],
  );
}

/** How often a conversation's state is read where the server can't push it, in milliseconds. */
const EVERY = 2_000;
const turnsView = sessionTurnsViewRef();
/** The turns of a conversation, oldest first. */
export const useTurns = (session: string | undefined) => useView(turnsView, { sessionId: session ?? "" }, { client: useClient(), pollIntervalMs: EVERY, enabled: session !== undefined }).value;

/** Whether a conversation that stopped waits for the user, and not for another teammate's reply, which it goes on from by itself. Unknown until read. */
export function useWaitsForUser(session: string, stopped: boolean): boolean | undefined {
  const client = useClient();
  const flowKind = useTeam()?.find((one) => one.id === MAKER)?.flow;
  const [waits, setWaits] = useState<boolean>();
  useEffect(() => {
    setWaits(undefined); // the last stop's answer says nothing about this one
    if (!stopped || flowKind === undefined) return;
    let over = false;
    const read = () =>
      void client.sessions
        .list({ flowKind, state: { workerId: MAKER }, include: "status", limit: 100 })
        .then((all) => over || setWaits(all.find((one) => one.id === session)?.requestWaitsForUser), () => undefined);
    read();
    const timer = setInterval(read, EVERY);
    return () => {
      over = true;
      clearInterval(timer);
    };
  }, [client, flowKind, session, stopped]);
  return waits;
}

const talksView = workerSessionsViewRef();
/** The user's conversations with Maker, the newest first after its main one. */
const useTalks = () => useView(talksView, { worker: MAKER }, { client: useClient(), pollIntervalMs: EVERY }).value;
/** The conversations where Maker works now, or a coding agent for it. */
export function useWorking(): ReadonlySet<string> {
  const talks = useTalks();
  const { work: coding } = useCoding();
  return useMemo(() => new Set([...(talks ?? []).flatMap((one) => (one.running ? [one.id] : [])), ...coding.flatMap((one) => (one.state === "failed" ? [] : [one.sessionId]))]), [talks, coding]);
}

/** Work that failed is listed this long, in milliseconds. */
const RECENT = 7 * 24 * 60 * 60_000;
/** This many conversations are looked at for work that goes on or failed. */
const LOOKED = 12;
/** The conversations about something kept that were used lately. */
export function useRecentTalks(artifacts: readonly Listed[]): readonly { readonly session: string; readonly artifact: Listed }[] {
  const talks = useTalks();
  return useMemo(() => {
    const about = new Map(artifacts.flatMap((one) => (one.chat === undefined ? [] : [[one.chat, one] as const])));
    return (talks ?? [])
      .filter((one) => about.has(one.id) && !one.closed && Date.now() - one.updatedAt < RECENT)
      .slice(0, LOOKED)
      .map((one) => ({ session: one.id, artifact: about.get(one.id)! }));
  }, [talks, artifacts]);
}

type Listing = { id: string; ownerSessionId: string; title: string; status: string; assignee: string | null; error: string | null; run: { sessionId: string } | null; createdAt: number | null; updatedAt: number | null };
type Inbox = { tasks: readonly Listing[]; items: readonly { task: { board: string; taskId: string } | null; holds: readonly { ask: { prompt: string } }[] }[] };
/** One of the tasks Maker was given by a teammate, or gave a coding agent. */
export interface Work {
  /** The conversation the task stands in. */
  readonly sessionId: string;
  readonly taskId: string;
  readonly assignee: string;
  readonly title: string;
  readonly state: "queued" | "working" | "waiting" | "failed";
  /** What it asks, or why it failed. */
  readonly said: string;
  /** When it was filed, or failed. */
  readonly at: number;
}
const NO_WORK: readonly Work[] = [];
/** Every task open here that `of` takes, and those that failed lately: what waits for the user first, then the newest. They may be from before the screen opened until `answered`. */
function useTasksOf(of: (assignee: string | null) => boolean): { readonly work: readonly Work[]; readonly answered: boolean } {
  // Without the finished ones, which can be many.
  const { value, answered } = useLive<Inbox>("workforce-roster", "inbox");
  const work = useMemo(() => {
    if (value === undefined) return NO_WORK;
    const asked = new Map(value.items.flatMap((item) => (item.task === null ? [] : [[item.task.board + item.task.taskId, item.holds[0]?.ask.prompt ?? ""] as const])));
    const work = value.tasks
      .filter((task) => of(task.assignee))
      .map((task): Work => {
        const asks = asked.get(`${task.ownerSessionId}.tasks${task.id}`);
        const state = task.status === "failed" ? "failed" : asks !== undefined ? "waiting" : task.run === null ? "queued" : "working";
        return { sessionId: task.ownerSessionId, taskId: task.id, assignee: task.assignee!, title: task.title, state, said: state === "failed" ? (task.error ?? "") : (asks ?? ""), at: (state === "failed" ? task.updatedAt : task.createdAt) ?? 0 };
      });
    return work.filter((one) => one.state !== "failed" || Date.now() - one.at < RECENT).sort((a, b) => Number(b.state === "waiting") - Number(a.state === "waiting") || b.at - a.at);
  }, [value, of]);
  return { work, answered };
}
const isMaker = (assignee: string | null) => assignee === MAKER;
/** The tasks Maker was given. */
export const useWork = () => useTasksOf(isMaker);
/** The tasks coding agents have open, and those that failed lately, from every conversation. */
export const useCoding = () => useTasksOf(isCoder);
/** What a coding agent makes now for conversation `session`. */
export const codingIn = (coding: readonly Work[], session: string): Work | undefined => coding.find((one) => one.sessionId === session && one.state !== "failed");

const HIDDEN = "artifacts.hidden";
/** The failures the user put away: a task's id, or that of the turn that failed. */
export function useHidden(): readonly [ReadonlySet<string>, (id: string) => void] {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(JSON.parse(localStorage.getItem(HIDDEN) ?? "[]") as string[]));
  const hide = useCallback((id: string) => {
    setHidden((now) => {
      const next = [...now, id].slice(-200);
      localStorage.setItem(HIDDEN, JSON.stringify(next));
      return new Set(next);
    });
  }, []);
  return [hidden, hide];
}
