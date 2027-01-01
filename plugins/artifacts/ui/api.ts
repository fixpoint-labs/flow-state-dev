/** The plugin's data as its screens read and change it, and how they put work to Maker. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ClientHttpError, createClient, viewRef, type Client } from "@flow-state-dev/client";
import { errorText, newId, useLive, useRun, useTeam, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useClient, useFlowContext } from "@flow-state-dev/react";
import { applyData, chunked, type Artifact, type Data, type DataChange, type Listed, squash, type Version } from "./rules";
import { modelBehind, type Template, type TemplateWords } from "./templates";

const FLOW = "artifacts";
export const MAKER = "artifacts.maker";

/** Every artifact in short, newest change first. */
export function useList() {
  const { value, failed, refresh } = useLive<{ artifacts: readonly Listed[] }>(FLOW, "list");
  return { artifacts: value?.artifacts, failed, refresh };
}

/** One artifact with its versions. `null` once it was deleted. */
export function useOne(id: string) {
  const { value, failed, refresh } = useLive<{ artifact: Artifact | null }>(FLOW, "one", { id });
  return { artifact: value?.artifact, failed, refresh };
}

/** The user's templates, newest first. */
export function useTemplates() {
  const { value, failed, refresh } = useLive<{ templates: readonly Template[] }>(FLOW, "templates");
  return { templates: value?.templates, failed, refresh };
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

type Answer = { readonly ok: boolean; readonly said?: string; readonly id?: string; readonly version?: number };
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
/** What is being written to Maker about `about`, kept while the window is open: looking at something else must not cost a long request. */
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

/** Opens the page of another plugin, or nothing when it isn't installed or can't be opened from here. */
export function useOther(slug: string, openPage: WorkstationLinks["openPage"] | undefined): ((item?: string) => void) | undefined {
  const { value } = useLive<readonly { key: string }[]>("app-ui", "fills", { slot: "workstation.pages" });
  return openPage !== undefined && value?.some((one) => one.key === slug) ? (item) => openPage(slug, item) : undefined;
}

// --- Work put to Maker. Each is a task of Workstation's, so it goes on when the page closes, starts again after a restart, and opens where every task does.

const ROSTER = "workforce-roster";
/** The teammate whose tasks they are: it can hand work to everyone. Each stands in a conversation of its own, apart from the user's. */
const LEAD = "teammates.chief-of-staff";
/** All it may do there is hear how the task ended. */
const QUIET = ["askSession", "askUser", "createTask", "tell", "updateTask"];
/** Marks a task put to Maker from here, with the artifact it changes behind it, if any. */
const LABEL = "artifacts:";
const TITLE = 80;

export interface Where {
  /** The conversation the task stands in. */
  readonly sessionId: string;
  readonly taskId: string;
}
/** Something Maker was asked for here: a change to artifact `about`, or "" for something new. */
export interface Order extends Where {
  readonly about: string;
  readonly text: string;
  readonly at: number;
  /** For a change: the version it starts from, and the newest one there was then. */
  readonly from?: number;
  readonly newest?: number;
}
/** How a task stands. `said` is Maker's words once it is done, what it asks while it waits, or what went wrong; `ran` the conversation Maker works on it in. */
export interface Standing {
  readonly state: "working" | "waiting" | "done" | "failed";
  readonly said: string;
  readonly ran?: string;
}
const STORED = "artifacts.orders";
const readOrders = (): readonly Order[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORED) ?? "[]");
    return Array.isArray(stored) ? (stored as Order[]).filter((one) => typeof one.taskId === "string") : [];
  } catch {
    return [];
  }
};
let orders: readonly Order[] | undefined;
const listeners = new Set<() => void>();
const allOrders = (): readonly Order[] => (orders ??= readOrders());
/** Starts from what is stored, not what this window last saw: another one may have written since. */
function setOrders(change: (now: readonly Order[]) => readonly Order[]) {
  orders = change(readOrders());
  localStorage.setItem(STORED, JSON.stringify(orders));
  for (const tell of listeners) tell();
}
const subscribe = (tell: () => void) => {
  // Nobody listened, so another window's changes went by unheard.
  if (listeners.size === 0) orders = readOrders();
  listeners.add(tell);
  const elsewhere = (event: StorageEvent) => {
    if (event.key !== STORED) return;
    orders = readOrders();
    tell();
  };
  window.addEventListener("storage", elsewhere);
  return () => {
    listeners.delete(tell);
    window.removeEventListener("storage", elsewhere);
  };
};
/** What Maker was asked for on the list's own form, oldest first. */
export function useOrders(): readonly Order[] {
  const all = useSyncExternalStore(subscribe, allOrders);
  return useMemo(() => all.filter((one) => one.about === ""), [all]);
}
export const forget = (order: Order) => setOrders((now) => now.filter((one) => one.taskId !== order.taskId));

type Row = { id: string; status: string; error: string | null; asks: readonly { ask: { prompt: string } }[]; run?: { sessionId: string } | null; detail: { answer: string | null } | null };
/** How `order` stands now, or nothing until it was read. */
export function useStanding(order: Order | undefined): Standing | undefined {
  const { value } = useLive<readonly Row[]>("harnesses", "codingBoard", { sessionId: order?.sessionId ?? "", taskId: order?.taskId }, { enabled: order !== undefined });
  return useMemo(() => {
    if (order === undefined || value === undefined) return undefined;
    const row = value.find((one) => one.id === order.taskId);
    if (row === undefined) return { state: "failed", said: "Its task isn’t there any more." };
    const ran = row.run?.sessionId;
    if (row.status === "done") return { state: "done", said: row.detail?.answer ?? "", ran };
    if (row.status === "cancelled") return { state: "failed", said: "You stopped it.", ran };
    if (row.status === "failed") return { state: "failed", said: row.error ?? "It doesn’t say why.", ran };
    const asks = row.asks[0]?.ask.prompt;
    return asks === undefined ? { state: "working", said: "", ran } : { state: "waiting", said: asks, ran };
  }, [order, value]);
}

type Listing = { id: string; ownerSessionId: string; title: string; status: string; assignee: string | null; labels: readonly string[]; error: string | null; run: { sessionId: string } | null; createdAt: number | null; updatedAt: number | null };
type Inbox = { tasks: readonly Listing[]; items: readonly { task: { board: string; taskId: string } | null; holds: readonly { ask: { prompt: string } }[] }[] };
/** One of Maker's tasks, whoever gave it. */
export interface Work extends Where {
  readonly title: string;
  readonly state: "queued" | "working" | "waiting" | "failed";
  /** What it asks, or why it failed. */
  readonly said: string;
  /** The artifact it changes, when it was asked for here. */
  readonly about?: string;
  /** When it was filed, or failed. */
  readonly at: number;
}
/** A failed task is listed this long, in milliseconds. */
const RECENT = 7 * 24 * 60 * 60_000;
/** Every task Maker has open, and those that failed lately: what waits for the user first, then the newest. */
export function useWork(): readonly Work[] {
  // Without the finished ones, which can be many.
  const { value } = useLive<Inbox>(ROSTER, "inbox");
  return useMemo(() => {
    const asked = new Map((value?.items ?? []).flatMap((item) => (item.task === null ? [] : [[item.task.board + item.task.taskId, item.holds[0]?.ask.prompt ?? ""] as const])));
    const work = (value?.tasks ?? [])
      .filter((task) => task.assignee === MAKER)
      .map((task): Work => {
        const asks = asked.get(`${task.ownerSessionId}.tasks${task.id}`);
        const state = task.status === "failed" ? "failed" : asks !== undefined ? "waiting" : task.run === null ? "queued" : "working";
        const label = task.labels.find((one) => one.startsWith(LABEL));
        return { sessionId: task.ownerSessionId, taskId: task.id, title: task.title, state, said: state === "failed" ? (task.error ?? "") : (asks ?? ""), about: label?.slice(LABEL.length), at: (state === "failed" ? task.updatedAt : task.createdAt) ?? 0 };
      });
    return work.filter((one) => one.state !== "failed" || Date.now() - one.at < RECENT).sort((a, b) => Number(b.state === "waiting") - Number(a.state === "waiting") || b.at - a.at);
  }, [value]);
}
/** The artifacts Maker is changing now. */
export function useWorking(): ReadonlySet<string> {
  const work = useWork();
  return useMemo(() => new Set(work.flatMap((one) => (one.state === "failed" || !one.about ? [] : [one.about]))), [work]);
}

const HIDDEN = "artifacts.hidden";
/** The failed tasks the user put away. */
export function useHidden(): readonly [ReadonlySet<string>, (taskId: string) => void] {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(JSON.parse(localStorage.getItem(HIDDEN) ?? "[]") as string[]));
  const hide = useCallback((taskId: string) => {
    setHidden((now) => {
      const next = [...now, taskId].slice(-200);
      localStorage.setItem(HIDDEN, JSON.stringify(next));
      return new Set(next);
    });
  }, []);
  return [hidden, hide];
}

/** Between two tries to reach the server, in milliseconds. */
const AGAIN = 2_000;
/** For this long after sending, in milliseconds, the server may not have heard of it yet. */
const ARRIVING = 20_000;
/** Run an action of the tasks in conversation `sessionId`. It runs once, even when the answer to sending it is lost. */
async function onTasks(client: Client, sessionId: string, action: string, input: Record<string, unknown>): Promise<{ taskId?: string }> {
  const flow = await flowOf(client, LEAD);
  const requestId = newId("artifacts");
  const sent = Date.now();
  await client
    .flow(flow)
    .send(action, input, { sessionId, requestId })
    .catch((error: unknown) => {
      // Turned down, so nothing runs. Any other failure leaves that open, and asking after it will tell.
      if (error instanceof ClientHttpError) throw error;
    });
  for (;;) {
    try {
      const done = await client.flow(flow).request(requestId).result({ pollMs: 150 });
      const output = (done.output ?? {}) as { ok?: boolean; error?: string; taskId?: string };
      if (done.status !== "completed" || output.ok === false) throw new Refusal((done.error?.message ?? output.error ?? "Workstation didn’t take it. Try again.").replace(/^[a-z_]+: /, ""));
      return output;
    } catch (error) {
      if (error instanceof Refusal || Date.now() - sent > ARRIVING) throw error;
      await new Promise((go) => setTimeout(go, AGAIN));
    }
  }
}
class Refusal extends Error {}
async function flowOf(client: Client, worker: string): Promise<string> {
  const roster = (await client.view(viewRef(ROSTER, "roster"))).value as { id: string; flow: string }[];
  const found = roster.find((one) => one.id === worker);
  if (found === undefined) throw new Error(`${worker === MAKER ? "Maker" : "Chief of Staff"} isn’t on your team any more.`);
  return found.flow;
}
/** The finished task from here that Maker worked on in conversation `ran`: what comes next goes on there, where Maker still knows what was said. */
async function earlier(client: Client, ran: string): Promise<Where | undefined> {
  if (ran === "") return undefined;
  const { tasks } = (await client.view(viewRef(ROSTER, "inbox"), { done: true } as never)).value as Inbox;
  const task = tasks.filter((one) => one.run?.sessionId === ran && one.status === "done" && one.labels.some((label) => label.startsWith(LABEL))).at(-1);
  return task === undefined ? undefined : { sessionId: task.ownerSessionId, taskId: task.id };
}

/** Puts something to Maker about `about`. With `ran`, it goes on in that conversation when it can. */
export function useSend(about: string) {
  const client = useClient();
  return useCallback(
    async (text: string, message: string, go: { ran?: string; from?: number; newest?: number } = {}) => {
      await flowOf(client, MAKER);
      const after = await earlier(client, go.ran ?? "");
      const line = text.trim().split("\n")[0]!;
      const task = { goal: message, title: line.length > TITLE ? `${line.slice(0, TITLE - 1)}…` : line, labels: [LABEL + about] };
      const sessionId = after?.sessionId ?? (await client.flow(await flowOf(client, LEAD)).createSession({ state: { workerId: LEAD, disabledTools: QUIET } })).id;
      // To the conversation, so that no model runs only to hear that it is done.
      const { taskId } = await onTasks(client, sessionId, "createTask_tasks", after === undefined ? { ...task, assignee: MAKER, resultTo: "conversation" } : { ...task, followUpOf: after.taskId });
      setOrders((now) => [...now.filter((one) => about === "" || one.about !== about), { about, text, at: Date.now(), from: go.from, newest: go.newest, sessionId, taskId: taskId! }]);
    },
    [client, about],
  );
}

/** What Maker was asked last about artifact `about`, how it stands, and a way to stop it. */
export function useMaker(about: string) {
  const client = useClient();
  const all = useSyncExternalStore(subscribe, allOrders);
  const order = useMemo(() => all.find((one) => one.about === about), [all, about]);
  const standing = useStanding(order);
  const send = useSend(about);
  /** Have Maker stop: its run, and then the task. One that just finished is none the worse. */
  const stop = useCallback(async () => {
    if (order === undefined) return;
    const { value } = await client.view(viewRef("harnesses", "codingBoard"), { sessionId: order.sessionId, taskId: order.taskId } as never);
    const run = (value as readonly { id: string; run?: { requestId: string } | null }[]).find((one) => one.id === order.taskId)?.run;
    await onTasks(client, order.sessionId, "updateTask_tasks", { id: order.taskId, status: "cancelled" }).catch(() => undefined);
    if (run) await client.flow(await flowOf(client, MAKER)).request(run.requestId).abort().catch(() => undefined);
  }, [client, order]);
  return { order, standing, send, stop };
}
