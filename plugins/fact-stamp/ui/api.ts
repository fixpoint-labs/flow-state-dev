/** What the panel reads and does: the sheet of a document, what its conversations opened and said, and its versions. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { viewRef, type Client } from "@flow-state-dev/client";
import { errorText, newId, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { due, EMPTY, MOST, type Edition, type Fact, putRight, type Sheet, somethingNew, working } from "./facts";
import { diff, LONGEST, type Material, readable, siteOf } from "./text";

/** A document as the Artifacts plugin keeps it: the part of it read here. */
export interface Document {
  readonly id: string;
  readonly title: string;
  readonly versions: readonly { readonly n: number; readonly key: string; readonly at: number; readonly by: string; readonly session: string }[];
}
type Item = { type: string; status?: string; output?: unknown; role?: string; agentName?: string; metadata?: { taskBrief?: { taskId?: string } }; content?: readonly { type: string; text?: string; data?: string; mediaType?: string; filename?: string }[] };

/** A search page lists sources and isn't one. */
const isSearch = (at: string): boolean => /[?&](?:search|q|query)=/i.test(at);
/** What Artifacts writes over the user's words when they ask Maker for something there. */
const REQUEST = /^(?:Change artifact \S+, starting from |Make this from template |Make this, as kind |Make this and save )[^\n]*\n\n/;
/** An attached file's text. It comes as Base64, with or without the front of a data address. */
function textOf(data: string): string {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(data.replace(/^data:[^,]*,/, "")), (char) => char.charCodeAt(0)));
  } catch {
    return "";
  }
}
/** What one item of a conversation holds that a fact can rest on. A teammate's own words are no source, and neither is a task one teammate wrote for another: only the tasks in `typed` are the user's words. */
function materialsIn(item: Item, typed: ReadonlySet<string>): Material[] {
  if (item.type === "message") {
    if (item.role !== "user" || item.agentName !== undefined) return [];
    const task = item.metadata?.taskBrief?.taskId;
    const words = (text: string) => (task === undefined ? text : typed.has(task) ? text.slice(text.indexOf("\n\n") + 2) : "").replace(REQUEST, "");
    return (item.content ?? []).flatMap((part): Material[] => {
      if (part.type === "output_text") return [{ how: "you", title: "You, in the conversation", at: "", text: words(part.text ?? "") }];
      if (part.type === "file" && /^text\/|json|csv|xml|yaml/.test(part.mediaType ?? "")) return [{ how: "added", title: part.filename ?? "A file you attached", at: "", text: textOf(part.data ?? "") }];
      return [];
    });
  }
  if (item.type !== "tool_output" || item.status !== "completed" || typeof item.output !== "object" || item.output === null) return [];
  const { kind, status, path, content, url, title, markdown, metadata } = item.output as Record<string, unknown> & { metadata?: { statusCode?: number } };
  if (kind === "read" && status === "ok" && typeof path === "string" && typeof content === "string") return [{ how: "file", title: path, at: path, text: content }];
  // An error page has words too, and says nothing about anything.
  if (typeof url === "string" && typeof markdown === "string" && (metadata?.statusCode ?? 200) < 400 && !isSearch(url)) return [{ how: "web", title: typeof title === "string" && title !== "" ? title : url, at: url, text: markdown }];
  return [];
}

const PAGE = 100;
/** The newest things of a conversation that count, newest first. */
async function readSession(client: Client, sessionId: string, typed: ReadonlySet<string>): Promise<Material[]> {
  const read = async (offset: number, limit: number) => (await client.sessions.state(sessionId, { includeItems: true, itemTypes: ["message", "tool_output"], offset, limit })) as unknown as { items?: Item[]; pagination?: { total: number } };
  // Oldest first, so the end has to be known.
  const total = (await read(0, 1)).pagination?.total ?? 0;
  const found: Material[] = [];
  for (let end = total; end > Math.max(0, total - 6 * PAGE); end -= PAGE) {
    const from = Math.max(0, end - PAGE);
    found.push(...((await read(from, end - from)).items ?? []).reverse().flatMap((item) => materialsIn(item, typed)));
  }
  return found;
}
type Filed = { readonly id: string; readonly ownerSessionId: string; readonly labels: readonly string[]; readonly run: { readonly sessionId: string } | null };
/**
 * What the conversations that made a document hold. A teammate handed the work as a task did it in a
 * conversation of its own, so the one it was filed in is read too: that is where the user spoke.
 */
async function readSessions(client: Client, sessions: readonly string[]): Promise<Material[]> {
  const { tasks } = (await client.view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: readonly Filed[] };
  const made = tasks.filter((task) => task.run !== null && sessions.includes(task.run.sessionId));
  // Artifacts files what the user types on its page as a task, under a label of its own.
  const typed = new Set(made.filter((task) => task.labels.some((label) => label.startsWith("artifacts:"))).map((task) => task.id));
  const from = made.filter((task) => !typed.has(task.id)).map((task) => task.ownerSessionId);
  // One that was deleted since holds nothing any more.
  return (await Promise.all([...new Set([...sessions, ...from])].map((one) => readSession(client, one, typed).catch(() => [])))).flat();
}
/** Each text once, the newest first, within what one check takes. */
function within(all: readonly Material[]): Material[] {
  const seen = new Set<string>();
  let room: number = MOST.sources;
  return all.flatMap((one) => {
    const text = one.text.slice(0, MOST.source);
    const key = `${one.how} ${one.at} ${text}`;
    if (text.trim().length < 12 || seen.has(key) || text.length > room) return [];
    seen.add(key);
    room -= text.length;
    return [{ ...one, title: one.title.slice(0, LONGEST.name), at: one.at.slice(0, LONGEST.address), text }];
  }).slice(0, 400);
}

/** The text of a version never changes, so each is read once. */
const texts = new Map<string, Promise<string | null>>();
function textOfVersion(client: Client, key: string): Promise<string | null> {
  let reading = texts.get(key);
  if (reading === undefined) {
    reading = client.view(viewRef("artifacts", "content"), { key } as never).then((read) => (read.value as { text: string | null }).text);
    reading.catch(() => texts.delete(key));
    texts.set(key, reading);
  }
  return reading;
}
/** Every version of `document` with its text, newest first, once `wanted`. */
export function useEditions(document: Document, wanted: boolean): readonly Edition[] | undefined {
  const client = useClient();
  const [editions, setEditions] = useState<readonly Edition[]>();
  const newest = document.versions.at(-1)!.key;
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    Promise.all([...document.versions].reverse().map(async ({ key, ...version }) => ({ ...version, content: (await textOfVersion(client, key)) ?? "" }))).then(
      (read) => current && setEditions(read),
      (error) => console.warn(`fact-stamp: ${errorText(error)}`),
    );
    return () => {
      current = false;
    };
    // The versions are a new list at every read; the newest says whether they changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, newest, wanted]);
  return editions;
}
/** A document by its id, kept current, with the text of its newest version. `document` is null once it is gone. */
export function useDocument(id: string) {
  const { value, failed, answered, refresh } = useLive<{ artifact: Document | null }>("artifacts", "one", { id });
  return { document: value?.artifact, content: useNewest(value?.artifact), failed, answered, refresh };
}
/** The text of the newest version of `document`. */
function useNewest(document: Document | null | undefined): string | undefined {
  const client = useClient();
  const key = document?.versions.at(-1)!.key;
  const [read, setRead] = useState<{ key: string; text: string }>();
  useEffect(() => {
    if (key === undefined) return;
    let current = true;
    textOfVersion(client, key).then((text) => current && text !== null && setRead({ key, text }), (error) => console.warn(`fact-stamp: ${errorText(error)}`));
    return () => {
      current = false;
    };
  }, [client, key]);
  return read?.key === key ? read?.text : undefined;
}

type Listed = { id: string; name: string | null; settings?: { model?: string | null } };
const useTeam = () => useLive<Listed[]>("workforce-roster", "roster").value;
/** A teammate's name; "you" for the user. */
export function useNames(): (id: string) => string {
  const team = useTeam();
  return useCallback((id) => (id === "" ? "you" : (team?.find((one) => one.id === id)?.name ?? "a teammate")), [team]);
}

/** What is known of the newest version of `document`, and what the user can change in it. It checks nothing by itself. */
export function useSheet(document: Document, content: string) {
  const run = useRun("fact-stamp");
  const save = useRun("artifacts");
  const live = useLive<Sheet>("fact-stamp", "sheet", { document: document.id });
  const [answered, setAnswered] = useState<{ sheet: Sheet; over: Sheet | undefined }>();
  // An answer counts until the next read.
  const sheet = answered !== undefined && answered.over === live.value ? answered.sheet : live.value;
  const change = async (action: string, input: Record<string, unknown>) => {
    const { sheet: after, refused } = await run<{ sheet?: Sheet; refused?: string }>(action, { document: document.id, ...input });
    if (refused !== undefined) throw new Error(refused);
    setAnswered({ sheet: after!, over: live.value });
    live.refresh();
  };
  const keep = (fact: Fact, note: string | null) => change("keep", { fact: fact.id, note });
  /** Save a version that says what the sources say. */
  const correct = async (facts: readonly Fact[]) => {
    const done = await save<{ ok: boolean; said?: string }>("save", { artifact: document.id, newest: document.versions.at(-1)!.n, title: "", kind: "document", content: putRight(content, facts), note: noteFor(facts), by: "", session: "", reply: "" });
    if (!done.ok) throw new Error(done.said ?? "It wasn't saved.");
  };
  return { sheet, live, change, keep, correct };
}

/**
 * The facts of the newest version of `document`, kept current: while this is on screen, a version
 * not looked at yet is checked by itself, one part at a time.
 */
export function useFacts(document: Document, content: string) {
  const client = useClient();
  const run = useRun("fact-stamp");
  const team = useTeam();
  const { sheet, live, change, keep, correct } = useSheet(document, content);
  const newest = document.versions.at(-1)!;

  const sessions = [...new Set(document.versions.map((one) => one.session).filter((one) => one !== ""))].reverse().slice(0, 6).join(" ");
  const [materials, setMaterials] = useState<readonly Material[]>();
  const [failed, setFailed] = useState<string>();
  /** Goes up when the user wants the conversations read again. */
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    readSessions(client, sessions.split(" ").filter(Boolean)).then(
      (read) => current && setMaterials(within(read)),
      (error: unknown) => current && setFailed(errorText(error)),
    );
    return () => {
      current = false;
    };
  }, [client, sessions, newest.n, round]);

  const again = sheet !== undefined && materials !== undefined && somethingNew(sheet, materials);
  const left = useMemo(() => (sheet === undefined || materials === undefined ? undefined : due(sheet, content, again).length), [sheet, materials, content, again]);
  const nothing = materials !== undefined && sheet !== undefined && materials.length === 0 && sheet.added.length === 0;
  const [sending, setSending] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const busy = sending || (sheet !== undefined && working(sheet, Date.now()));
  /** A long document costs several rounds of model calls, so the user says so first. */
  const asks = left !== undefined && left > MOST.check && !agreed && sheet!.n === 0;

  const check = useCallback(async () => {
    setFailed(undefined);
    // Being read again.
    if (materials === undefined) return;
    setSending(true);
    const by = newest.by === "" ? undefined : team?.find((one) => one.id === newest.by)?.settings?.model;
    try {
      await run("check", { document: document.id, n: newest.n, content, materials, writer: by ?? "intent/chat", again });
    } catch (error) {
      setFailed(errorText(error));
    } finally {
      live.refresh();
      // The read that brings the outcome is on its way. Until it lands the same part looks undone.
      setTimeout(() => setSending(false), 600);
    }
  }, [run, live.refresh, team, document.id, newest.n, newest.by, content, materials, again]);
  const next = useRef(check);
  next.current = check;
  const goes = team !== undefined && left !== undefined && left > 0 && !nothing && !busy && !asks && failed === undefined && sheet?.trouble === null;
  useEffect(() => {
    if (goes) void next.current();
  }, [goes]);

  return {
    sheet: sheet ?? EMPTY,
    materials: materials ?? [],
    loading: sheet === undefined || left === undefined,
    offline: live.failed !== undefined,
    refresh: live.refresh,
    nothing,
    busy: busy && !nothing,
    left: left ?? 0,
    asks,
    trouble: failed ?? sheet?.trouble ?? undefined,
    /** Go on with a long document, or after something went wrong. */
    check: () => {
      setAgreed(true);
      setRound((n) => n + 1);
      return check();
    },
    keep,
    addSource: (name: string, text: string) => change("addSource", { id: newId("source"), name, text }),
    removeSource: (id: string) => change("removeSource", { id }),
    correct,
  };
}
export type Facts = ReturnType<typeof useFacts>;

function noteFor(facts: readonly Fact[]): string {
  const [only] = facts;
  if (facts.length > 1 || only === undefined) return `Corrected ${facts.length} facts from their sources`;
  const parts = diff(readable(only.says).words, readable(only.wording!).words);
  const words = (kind: string) => parts.filter((one) => one.kind === kind).map((one) => one.words).join(" ");
  return `Corrected “${words("out")}” to “${words("in")}”, from ${only.passage!.source.how === "you" ? "what you said" : siteOf(only.passage!.source)}`;
}
