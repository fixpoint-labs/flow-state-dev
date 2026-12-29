/** The plugin's data as its screens read and change it, and how they put work to Maker. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ClientHttpError, viewRef, type Client } from "@flow-state-dev/client";
import type { Artifact, Listed, Version } from "./rules";
import { errorText, newId, useLive, usePageClient, useRun, useTeam, type Links } from "./shared/page";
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
  const client = usePageClient();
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
const HELD = 12;
/** One version's content. */
export function useContent(key: string) {
  const client = usePageClient();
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

/** Typing may pause this long, in milliseconds, before a search goes out. */
const PAUSE = 250;
/** Where the words are found inside artifacts, as the text around them by artifact id. Nothing while it looks. */
function useSearch(words: string): Readonly<Record<string, string>> | undefined {
  const client = usePageClient();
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
export function useOther(slug: string, openPage: Links["openPage"]): ((item?: string) => void) | undefined {
  const { value } = useLive<readonly { key: string }[]>("app-ui", "fills", { slot: "teammates.pages" });
  return openPage !== undefined && value?.some((one) => one.key === slug) ? (item) => openPage(slug, item) : undefined;
}

// --- Work put to Maker. It goes on when the page closes or the page reloads, so it is kept with the page and not a screen.

/** Something Maker was asked for: a change to artifact `about`, or "" for something new. */
export interface Order {
  readonly about: string;
  readonly text: string;
  readonly flow: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly at: number;
  /** For a change: the version it starts from, and the newest one there was then. */
  readonly from?: number;
  readonly newest?: number;
  readonly state: "working" | "done" | "failed";
  /** Maker's words once it is done, or what went wrong. */
  readonly said?: string;
}
const STORED = "artifacts.orders";
const readOrders = (): readonly Order[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORED) ?? "[]");
    return Array.isArray(stored) ? (stored as Order[]) : [];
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
  // Another window, or another part of this page, asked or finished.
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

/** Requests this page is waiting on already. */
const followed = new Set<string>();
/** Between two tries to reach the server, in milliseconds. */
const AGAIN = 2_000;
/** For this long after sending, in milliseconds, the server may not have heard of it yet. */
const ARRIVING = 20_000;
function follow(client: Client, one: Order) {
  if (followed.has(one.requestId)) return;
  followed.add(one.requestId);
  const end = (state: "done" | "failed", said: string) => setOrders((now) => now.map((other) => (other.requestId === one.requestId ? { ...other, state, said } : other)));
  const wait = (): Promise<void> => client
    .flow(one.flow)
    .request(one.requestId)
    .result()
    .then((result) => {
      if (result.status === "completed") return end("done", typeof result.output === "string" ? result.output : "");
      end("failed", result.status === "aborted" ? "You stopped it." : (result.error?.message ?? "It ended early."));
    })
    .catch((error: unknown) => {
      // Only the server can say it is over. Not reaching it says nothing about Maker, who works on.
      if (error instanceof ClientHttpError && error.status === 404 && Date.now() - one.at > ARRIVING) return end("failed", "Teammates knows nothing of it. Try it again.");
      setTimeout(() => void wait(), AGAIN);
    });
  void wait();
}

type Row = { id: string; flow: string };
/** Where a message to Maker goes. */
async function addressOf(client: Client, session: string): Promise<{ flow: string; sessionId: string }> {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as Row[];
  const maker = roster.find((one) => one.id === MAKER);
  if (maker === undefined) throw new Error("Maker isn’t on your team any more.");
  // A change goes on in the conversation that made the artifact, when that was Maker's.
  const theirs = session === "" ? [] : ((await client.view(viewRef("workforce-roster", "workerSessions"), { worker: MAKER } as never)).value as { id: string }[]);
  const sessionId = theirs.some((one) => one.id === session) ? session : (await client.flow(maker.flow).createSession({ state: { workerId: MAKER } })).id;
  return { flow: maker.flow, sessionId };
}

/** The artifacts Maker is changing now. */
export function useWorking(): ReadonlySet<string> {
  const client = usePageClient();
  const all = useSyncExternalStore(subscribe, allOrders);
  useEffect(() => {
    for (const one of all) if (one.state === "working") follow(client, one);
  }, [client, all]);
  return useMemo(() => new Set(all.filter((one) => one.state === "working").map((one) => one.about)), [all]);
}

/** What Maker was asked about `about`, and a way to ask. */
export function useMaker(about: string) {
  const client = usePageClient();
  const all = useSyncExternalStore(subscribe, allOrders);
  const mine = useMemo(() => all.find((one) => one.about === about), [all, about]);
  useEffect(() => {
    for (const one of all) if (one.state === "working") follow(client, one);
  }, [client, all]);
  const forget = useCallback(() => setOrders((now) => now.filter((one) => one.about !== about)), [about]);
  const send = useCallback(
    async (text: string, message: string, go: { session?: string; from?: number; newest?: number } = {}) => {
      const { flow, sessionId } = await addressOf(client, go.session ?? "");
      // Written down first, under an id of its own: it runs even when the answer to sending it is lost.
      const requestId = newId("artifacts");
      setOrders((now) => [...now.filter((one) => one.about !== about), { about, text, state: "working", at: Date.now(), from: go.from, newest: go.newest, flow, sessionId, requestId }]);
      try {
        await client.flow(flow).send("respond", { message }, { sessionId, requestId });
      } catch (error) {
        // Turned down, so nothing runs. Any other failure leaves that open, and following it will tell.
        if (!(error instanceof ClientHttpError)) return;
        setOrders((now) => now.filter((one) => one.requestId !== requestId));
        throw error;
      }
    },
    [client, about],
  );
  /** Have Maker stop. How it ended comes back as it always does; one that just finished is none the worse. */
  const stop = useCallback(async () => {
    if (mine?.state === "working") await client.flow(mine.flow).request(mine.requestId).abort().catch(() => undefined);
  }, [client, mine]);
  return { order: mine, send, forget, stop };
}
