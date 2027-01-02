/**
 * A stand-in for the lab's server at the client's fetch, for a screen test
 * that draws tasks from rows the test names: each conversation's coding board
 * as harness-manager's view answers it (a task's `detail`, its answer read as
 * the run's `report` and its `requests` only on the task the read's `taskId`
 * names, as the view fills them), each session's stored items
 * and the items the test pushes on it after (its follow hears a notice and
 * reads them, as on a host with push), each run's recorded plan, files
 * and pull requests, and a session's flow. Every other POST is recorded and
 * answered done, or as `answer` says. The screen still reads through
 * `src/app/` and the real client; only the host behind them is stood in for.
 * `TestProvider` puts a tree under the lab's provider on a client over it,
 * merged with the scripted server's when a test hands it one, inside an area
 * a task's sheet draws over.
 */
import { lookOf } from "../src/lib/looks";
import { createElement, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createClient, type Client, type ClientFetch, type SessionConnectionStatus, type WireTopic } from "@flow-state-dev/client";
import { runReport, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { suspensionHoldId, taskView, type InboxHold } from "@flow-state-dev/orchestration/inbox";
import type { WorkItemList, WorkItemTask } from "@flow-state-dev/work-items/browser";
import type { InboxViewValue, RosterEntry } from "@flow-state-dev/workforce/browser";
import { AppProvider, useAppClient } from "../src/app";
import { SessionOverlayArea, SessionOverlayProvider } from "@flow-state-dev/ui/components/session-overlay.tsx";
import type { ConversationView, WindowMark } from "../src/lib/conversation";
import type { ScriptedServer } from "./scripted-server";
import { errorText } from "@flow-state-dev/core/helpers";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

/** What the stand-in serves. */
export interface StubData {
  /**
   * Each conversation's tasks by its session id, as the coding board view answers them. Read on
   * every view call, so a test that changes a row here changes what the server holds. A row's
   * `detail` is served on the read that names it only, as the view does.
   */
  board?: Record<string, CodingBoardTask[]>;
  /** Whose session each board's is, by session id: the worker the inbox view names. */
  owners?: Record<string, string>;
  /** Each session's stored items, by session id. */
  items?: Record<string, unknown[]>;
  /** Request start times as replayed in their request-created events. */
  requestStarts?: Record<string, number>;
  /** Each run's recorded plan, by request id, as the recorded work view answers it. */
  plan?: Record<string, { title: string; status: string | null }[]>;
  /**
   * Each run session's recorded files (a path, or a path and how many of its edits landed) and pull
   * requests, as harness-manager's direct reads read them. A section left out is one the run's
   * harness records none of. The coding board carries a run session's pull requests on each of
   * its tasks too (`recordedPullRequests`), as the view reads them from the same record.
   */
  recorded?: Record<string, { files?: (string | { path: string; applied: number })[]; pullRequests?: { number: number; url: string; title: string | null; state?: string | null }[] }>;
  /** Every coding board read fails, as a server that lost the board does: the screen keeps its last rows, stale. */
  boardFails?: boolean;
  /** Only the open task's read (the one naming a `taskId`) fails; the conversation's board read answers. */
  detailFails?: boolean;
  /** The user's routines, as Workforce's routines view answers them (every teammate's). Absent: none. */
  routines?: unknown[];
  /** Each pull request's shared record, by its key (`github.com/acme/app/7`), as the work item view answers it. Read on every view call. Absent: none. */
  records?: Record<string, unknown>;
  /** The work items' own views: the list, what waits on you, and your tasks for items. Read on every view call. Absent: nothing. */
  work?: { list?: Partial<WorkItemList>; needs?: unknown[]; tasks?: WorkItemTask[]; talk?: { session: string } };
  /** The team, as the roster view answers it. Absent: nobody. */
  roster?: RosterEntry[];
  /** Answers a POST the screen made: a throw fails it as the board's refusal does. Absent: done. */
  answer?: (posted: Posted) => unknown;
  /** Holds the open task's read (the one naming a `taskId`) until it resolves, as a slow host does. */
  detailWait?: () => Promise<void>;
  /** Holds a session's history read until it resolves, as a slow host does. Each read is kept in `historyReads`. */
  historyWait?: (sessionId: string) => Promise<void>;
}

/** One POST the screen made: its path and parsed body. */
export interface Posted {
  path: string;
  body: Record<string, unknown>;
}

/** How long a test waits for what the first board read draws (a popup's title, a panel's row): the page draws, reads, then draws again, and a full suite's load can stretch that to seconds. */
export const POPUP_READ = { timeout: 5_000 };

/**
 * A coding board row: the fields a test names over a plain pending row with nothing open. Its
 * `title` and `state` are the view's own (`taskView` of the row with its `asks`) unless the test names them.
 */
export const codingTask = (fields: Partial<CodingBoardTask> & { id: string }): CodingBoardTask => {
  const task = {
    goal: fields.title ?? fields.id,
    status: "pending",
    attempts: 0,
    asks: [],
    harness: null,
    modelRefused: null,
    review: null,
    landed: null,
    error: null,
    pullRequests: [],
    runFlow: null,
    detail: null,
    report: null,
    ...fields,
  };
  const seen = taskView({ ...task, board: "s1" }, task.asks);
  return { ...task, title: fields.title ?? seen.title };
};

/**
 * An open hold on task `taskId` of Lead's board, as the view's `asks` carries it: a question,
 * answered through the board's `updateTask` on the conversation that filed it, or a review,
 * answered at the run's stop in `run-1`.
 */
/** Thrown by a test's `answer` to refuse the post as the server would: its status and its words, as the engine's answer route refuses a stop already resolved (409, `already-resolved`). */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly refused?: string,
  ) {
    super(message);
  }
}

/**
 * A hold as the board's read hands it over. A review is the run's stop, and its id is the Inbox's for a
 * suspension (`suspensionHoldId`): `id` names the stop and `requestId` the request it stopped in, as the
 * run's suspension item does, so the hold and a stop item with the same two are one stop.
 */
export const hold = (
  kind: "question" | "approval" | "review",
  prompt: string,
  { id = `hold-${kind}`, taskId = "t1", requestId = "q1", unanswerable = null as string | null, openedAt = 1 } = {},
): InboxHold =>
  ({
    id: kind !== "review" ? id : suspensionHoldId(requestId, id),
    source:
      kind !== "review"
        ? { kind: "task", flowId: "agent", sessionId: "conversation:teammates.chief-of-staff", action: "updateTask_tasks", taskId }
        : { kind: "suspension", flowId: "coder", sessionId: "run-1", requestId, suspensionId: id },
    ask: { kind, prompt },
    openedAt,
    answerable: unanswerable === null,
    unanswerable,
  }) as InboxHold;

/** What the inbox view answers of the board tasks: each open one, and an item for each that holds something for you, in the session it was filed in. */
export function inboxOfBoard(board: Record<string, CodingBoardTask[]>, owners: Record<string, string> = {}): Pick<InboxViewValue, "items" | "tasks"> {
  const open = Object.entries(board).flatMap(([sessionId, tasks]) => tasks.filter((task) => !["done", "completed", "cancelled"].includes(task.status)).map((task) => ({ task, sessionId, boardRef: `${sessionId}.tasks` })));
  return {
    items: open
      .filter(({ task }) => task.asks.length > 0)
      .map(({ task, boardRef }) => {
        const holds = task.asks as InboxViewValue["items"][number]["holds"];
        return { id: `${boardRef}/${task.id}`, task: { board: boardRef, taskId: task.id, title: task.title, assignee: task.assignee ?? null }, holds, since: holds[0]!.openedAt, answerable: true, unanswerable: null };
      }),
    tasks: open.map(({ task, sessionId, boardRef }) => ({ boardRef, ownerSessionId: sessionId, id: task.id, title: task.title, status: task.status, owner: owners[sessionId] === undefined ? sessionId : `@${owners[sessionId]}` })) as unknown as InboxViewValue["tasks"],
  };
}

/** A client over the stand-in, every POST made, each board read's input, and `push` for a new item a session keeps. */
export function stubServer(data: StubData = {}) {
  const board = data.board ?? {};
  const posts: Posted[] = [];
  const boardReads: { sessionId: string; taskId?: string }[] = [];
  const planReads: string[] = [];
  const historyReads: { sessionId: string; itemTypes: string | null }[] = [];
  const recordReads: string[] = [];
  // Each session's live follows, by the notice that wakes them: a popup and a card can follow the same run session.
  const follows = new Map<string, Set<() => void>>();
  // The items each session kept after its history read, with the time each was kept (`at`), for the changes read.
  const pushed = new Map<string, { at: number; item: unknown }[]>();
  // The ids of the items a changes read has answered, by session: what a follow has read.
  const delivered = new Map<string, Set<string>>();
  let at = 100;
  // Every request stream the screen opened, by request: each holds one of the browser's few connections to the host.
  const streamsOpened: string[] = [];
  // Every live follow the screen started, by session: it rides the socket, so it holds no connection of its own.
  const followsOpened: string[] = [];
  let requests = 0;
  const outputs = new Map<string, unknown>();
  const fetcher = (async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, "http://x");
    const path = parsed.pathname;
    if (init?.method === "POST") {
      const body = (typeof init.body === "string" ? JSON.parse(init.body) : {}) as Record<string, unknown>;
      if (path.endsWith("/views/codingBoard")) {
        const input = body.input as { sessionId: string; taskId?: string };
        boardReads.push(input);
        if (input.taskId !== undefined) await data.detailWait?.();
        if (data.boardFails || (data.detailFails && input.taskId !== undefined)) return new Response(JSON.stringify({ error: "The board can't be read." }), { status: 500, headers: { "content-type": "application/json" } });
        const tasks = (board[input.sessionId] ?? []).map((task) => {
          const named = task.id === input.taskId;
          const detail = named ? (task.detail ?? { answer: null, answerCut: false }) : null;
          const recordedPullRequests = task.recordedPullRequests ?? (data.recorded?.[task.run?.sessionId ?? ""]?.pullRequests ?? []).map((pr) => ({ host: "github.com", repository: null, ...pr, state: pr.state ?? null }));
          return { ...task, recordedPullRequests, detail, report: named ? runReport(detail?.answer) : null, requests: named ? (task.requests ?? null) : null };
        });
        return json({ output: tasks, topics: [] });
      }
      if (path.endsWith("/views/recordedWork")) {
        const { requestId } = body.input as { requestId: string };
        planReads.push(requestId);
        const steps = data.plan?.[requestId];
        return json({ output: { plan: steps === undefined ? null : { rows: steps.map((r, i) => ({ id: `p${i}`, ...r })), truncated: false }, pullRequests: { rows: [], truncated: false } }, topics: [] });
      }
      if (path.endsWith("/views/inbox")) return json({ output: inboxOfBoard(board, data.owners), topics: [] });
      if (/\/views\/(sessionTurns|workerMessages|workerSessions)$/.test(path)) return json({ output: [], topics: [] });
      if (path.endsWith("/views/routines")) return json({ output: { routines: data.routines ?? [] }, topics: [] });
      if (path.endsWith("/flows/work-item/views/item")) return json({ output: data.records?.[(body.input as { key: string }).key] ?? null, topics: [] });
      if (path.endsWith("/app-ui/views/fills")) return json({ output: [], topics: [] });
      if (path.endsWith("/views/roster")) return json({ output: data.roster ?? [], topics: [] });
      if (path.endsWith("/flows/work-item/views/named")) return json({ output: (body.input as { items: { key: string }[] }).items.flatMap(({ key }) => data.records?.[key] ?? []), topics: [] });
      if (path.endsWith("/flows/work-item/views/items")) return json({ output: { types: [], open: [], closed: { items: [], more: false }, observed: { items: [], more: false }, ...data.work?.list }, topics: [] });
      if (path.endsWith("/flows/work-item/views/needsYou")) return json({ output: data.work?.needs ?? [], topics: [] });
      if (path.endsWith("/flows/work-item/views/needsYouCount")) return json({ output: data.work?.needs?.length ?? 0, topics: [] });
      if (path.endsWith("/flows/work-item/views/tasks")) return json({ output: data.work?.tasks ?? [], topics: [] });
      if (path.endsWith("/flows/work-item/views/conversation")) return json({ output: data.work?.talk ?? null, topics: [] });
      // Nobody to hand work to: a test that needs delegates reads them off the scripted server.
      if (path.endsWith("/views/delegates")) return json({ output: { delegates: [], fallback: null, max: 25, filingSessionId: "s1" }, topics: [] });
      const posted = { path, body };
      posts.push(posted);
      requests += 1;
      const id = `r${requests}`;
      try {
        outputs.set(id, (await data.answer?.(posted)) ?? { ok: true });
      } catch (error) {
        if (error instanceof Refused) return new Response(JSON.stringify({ error: error.message, refused: error.refused }), { status: error.status, headers: { "content-type": "application/json" } });
        outputs.set(id, { ok: false, error: errorText(error) });
      }
      return json({ request: { id, flowId: path.split("/")[3], status: "completed" }, requestId: id, id, status: "completed", output: outputs.get(id) });
    }
    if (path.endsWith("/stream") && path.includes("/requests/")) {
      const requestId = path.split("/").at(-2)!;
      streamsOpened.push(requestId);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const startedAt = data.requestStarts?.[requestId];
          if (startedAt !== undefined) {
            const event = { stream: "request", type: "request.created", requestId, sequence_number: 1, status: "in_progress", ts: startedAt };
            controller.enqueue(new TextEncoder().encode(`event: request.created\ndata: ${JSON.stringify(event)}\n\n`));
          }
          init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    // A session's changes since a floor: the items pushed since then (the floor's overlap is the feed's to drop).
    const changes = /^\/api\/flows\/sessions\/([^/]+)\/changes$/.exec(path);
    if (changes !== null) {
      const sessionId = decodeURIComponent(changes[1]!);
      const since = Number(parsed.searchParams.get("since") ?? 0);
      const types = parsed.searchParams.get("item_types")?.split(",");
      const items = (pushed.get(sessionId) ?? [])
        .filter((kept) => kept.at >= since)
        .map((kept) => kept.item)
        .filter((item) => types === undefined || types.includes((item as { type: string }).type));
      for (const item of items) delivered.set(sessionId, (delivered.get(sessionId) ?? new Set()).add((item as { id: string }).id));
      return json({ at, sessionCreatedAt: 1, items, runs: [] });
    }
    if (path.endsWith("/state")) {
      const sessionId = path.split("/").at(-2)!;
      historyReads.push({ sessionId, itemTypes: parsed.searchParams.get("item_types") });
      await data.historyWait?.(sessionId);
      const items = data.items?.[sessionId] ?? [];
      const offset = Number(parsed.searchParams.get("offset") ?? 0);
      const limit = Number(parsed.searchParams.get("limit") ?? 200);
      const page = items.slice(offset, offset + limit);
      const nextOffset = offset + page.length;
      return json({ sessionId, flowKind: "f", at: 1, sessionCreatedAt: 1, clientData: {}, items: page, pagination: { offset, limit, total: items.length, hasMore: nextOffset < items.length, nextOffset } });
    }
    // A session's resources, as harness-manager's direct reads list them: a run's files and pull requests.
    const manifest = /^\/api\/flows\/sessions\/([^/]+)\/manifest$/.exec(path);
    if (manifest !== null) {
      recordReads.push(decodeURIComponent(manifest[1]!));
      const run = data.recorded?.[decodeURIComponent(manifest[1]!)];
      const collection = (ref: string, pattern: string) => ({ kind: "collection", ref, pattern, client: { state: { read: true } } });
      return json({
        resources: [...(run?.files === undefined ? [] : [collection("files", "observed-file-ops/**")]), ...(run?.pullRequests === undefined ? [] : [collection("prs", "observed-pull-requests/**")])],
      });
    }
    const listed = /^\/api\/flows\/sessions\/([^/]+)\/resources\/(files|prs)$/.exec(path);
    if (listed !== null) {
      recordReads.push(decodeURIComponent(listed[1]!));
      const run = data.recorded?.[decodeURIComponent(listed[1]!)];
      const items =
        listed[2] === "files"
          ? (run?.files ?? []).map((file) => {
              const { path, applied } = typeof file === "string" ? { path: file, applied: 1 } : file;
              return { topic: `run/inv/${path}`, clientData: { lastKind: "edited", appliedCount: applied } };
            })
          : (run?.pullRequests ?? []).map((pr) => ({ topic: `observed-pull-requests/${pr.number}`, clientData: pr }));
      return json({ items, nextCursor: null });
    }
    // A request's status with its stored result, as a board action reads its answer.
    const result = /\/requests\/([^/]+)\/status$/.exec(path);
    if (result !== null) return json({ status: "completed", result: { hasOutput: true, output: outputs.get(result[1]!) ?? { ok: true } } });
    if (path.startsWith("/api/flows/sessions/")) return json({ session: { id: path.split("/").at(-1), flowKind: "agent", updatedAt: 1, state: {} } });
    return json({});
  }) as ClientFetch;
  const base = createClient({ userId: "u", baseUrl: "", fetcher });
  // A session's live follow rides a socket double: push covers its topic, the socket's acknowledgement reads once,
  // and each pushed item is a notice on it. Every other subscription (the views') is the real client's, on its timer.
  const followSubscribe = (topics: readonly WireTopic[], options: { onChange: (notice: null) => void; onCoverage?: (coverage: "covered") => void }) => {
    const sessionId = (topics[0] as { id: string }).id;
    const wake = () => void setTimeout(() => options.onChange(null), 0);
    followsOpened.push(sessionId);
    follows.set(sessionId, (follows.get(sessionId) ?? new Set()).add(wake));
    queueMicrotask(() => {
      options.onCoverage?.("covered");
      wake();
    });
    return {
      close: () => {
        follows.get(sessionId)?.delete(wake);
        if (follows.get(sessionId)?.size === 0) follows.delete(sessionId);
      },
    };
  };
  const client: Client = {
    ...base,
    subscribe: ((topics: readonly WireTopic[], options: never) =>
      topics.length === 1 && topics[0]!.scope === "session" ? followSubscribe(topics, options) : base.subscribe(topics, options)) as Client["subscribe"],
  };
  return {
    client,
    /** The stand-in's fetch, as a connection's: react's own hooks under `FlowProvider` (an action, a view) reach the stand-in through it. */
    fetcher,
    posts,
    board,
    boardReads,
    /** Each session history read: the session it named, and the item types it kept (`null`: every type). */
    historyReads,
    /** Each direct read of a session's resources (its manifest, or a recorded collection's list), by the session it named. */
    recordReads,
    /** Each recorded work view read, by the run request it named. */
    planReads,
    /** Every request stream the screen opened, in order: the request each follows. */
    streamsOpened,
    /** Every live follow the screen started, in order: the session each follows. */
    followsOpened,
    /** Whether a feed follows session `sessionId` live, so an item pushed now reaches it. */
    streaming: (sessionId: string) => follows.has(sessionId),
    /** Whether a follow's read of session `sessionId` has answered item `itemId`. */
    delivered: (sessionId: string, itemId: string) => delivered.get(sessionId)?.has(itemId) === true,
    /** Session `sessionId` keeps `item`: its live follows hear the notice and read it, as on a host with push. */
    push: (sessionId: string, item: { requestId?: string }) => {
      at += 1;
      pushed.set(sessionId, [...(pushed.get(sessionId) ?? []), { at, item }]);
      for (const wake of follows.get(sessionId) ?? []) wake();
    },
  };
}

/**
 * The lab's provider for a test, on `client` (a stand-in server's, or none). With the scripted server
 * (`scripted-server.ts`, which answers the roster, the conversations and their other package views) it
 * keeps that one's client and connection, and the stand-in answers what the scripted one leaves to it:
 * the coding board and the recorded work views, a task's run sessions and flows, its board's actions, and
 * their resources. With neither, an empty stand-in.
 */
export function TestProvider({ server, client, children }: { server?: ScriptedServer; client?: Client; children?: ReactNode }) {
  const merged = server === undefined ? (client ?? EMPTY()) : client === undefined ? server.client : mergedClient(server, client);
  // An area for a task's sheet to draw over, as the app's conversation is: a popup drawn on its own has one too.
  const sheetArea = createElement(SessionOverlayProvider, null, createElement(SessionOverlayArea, null, children));
  return createElement(AppProvider, { client: merged, connection: server?.connection, pollIntervalMs: 100 }, sheetArea);
}

/** One merged client per pair, so a provider that draws again keeps its client. */
const merges = new WeakMap<ScriptedServer, WeakMap<Client, Client>>();
function mergedClient(server: ScriptedServer, stand: Client): Client {
  const known = merges.get(server)?.get(stand);
  if (known !== undefined) return known;
  const own = server.client;
  /** The scripted conversations are `conversation:<worker>`: every other session is the stand-in's. */
  const ofScripted = (sessionId: unknown) => typeof sessionId === "string" && sessionId.startsWith("conversation:");
  const sessions = new Proxy(own.sessions, {
    // A list is the scripted server's: it is what workforce's client reads to open a conversation.
    get: (target, key) => (sessionId: unknown, ...rest: unknown[]) => {
      const from = (key === "list" || ofScripted(sessionId) ? target : stand.sessions) as unknown as Record<PropertyKey, (...args: unknown[]) => unknown>;
      return from[key]!(sessionId, ...rest);
    },
  });
  /**
   * A flow's handle: a conversation's door (`respond`), its opening and its turns' aborts and retries are
   * the scripted server's; a board's actions (the Inbox client's posts) and a task's requests, the stand-in's.
   */
  const flow = (address: string) => {
    const scripted = own.flow(address) as unknown as Record<string, (...args: unknown[]) => unknown>;
    const stood = stand.flow(address) as unknown as Record<string, (...args: unknown[]) => unknown>;
    return new Proxy(stood, {
      get: (target, key) => {
        if (key === "send") return (action: unknown, ...rest: unknown[]) => (action === "respond" ? scripted : target).send!(action, ...rest);
        if (key === "createSession" || key === "identity") return scripted[key];
        if (key === "request") {
          return (id: string) => {
            const mine = own.flow(address).request(id) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
            const theirs = stand.flow(address).request(id) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
            // A scripted turn's request is the scripted server's; one it doesn't know is the stand-in's.
            return new Proxy(theirs, {
              get: (handle, verb) =>
                typeof mine[verb as string] === "function"
                  ? (...args: unknown[]) => mine[verb as string]!(...args).catch((error: { status?: number }) => (error?.status === 404 ? handle[verb as string]!(...args) : Promise.reject(error)))
                  : handle[verb as string],
            });
          };
        }
        return target[key as string];
      },
    });
  };
  const merged = {
    ...own,
    view: async (ref: { view: string }, input: unknown, options?: unknown) => {
      // What waits on you is on both: the scripted conversations' own, and the stand-in's board tasks.
      if (ref.view === "inbox") {
        const [mine, onBoard] = (await Promise.all([own, stand].map((from) => from.view(ref as never, input as never)))) as unknown as { value: InboxViewValue; topics: [] }[];
        return { ...mine!, value: { items: [...mine!.value.items, ...onBoard!.value.items], tasks: onBoard!.value.tasks } };
      }
      return (ref.view === "codingBoard" || ref.view === "recordedWork" ? stand : own).view(ref as never, input as never, options as never);
    },
    // A session's live follow is its server's. Any other subscription rides both: the scripted server's notices
    // wake a read at once, and the stand-in, a host with no push socket, has each read on its pace too.
    subscribe: (topics: readonly WireTopic[], options: unknown) => {
      const only = topics.length === 1 ? topics[0]! : undefined;
      if (only?.scope === "session") return (ofScripted(only.id) ? own : stand).subscribe(topics as never, options as never);
      const subscriptions = [own.subscribe(topics as never, options as never), stand.subscribe(topics as never, options as never)];
      return { close: () => subscriptions.forEach((subscription) => subscription.close()) };
    },
    sessions,
    flow,
    resources: stand.resources,
  } as unknown as Client;
  if (!merges.has(server)) merges.set(server, new WeakMap());
  merges.get(server)!.set(stand, merged);
  return merged;
}

/** An empty stand-in, once: a provider that draws again keeps its client. */
let empty: Client | undefined;
const EMPTY = (): Client => (empty ??= stubServer().client);

/**
 * A conversation's follower stood in for, for a screen test that draws the views it names:
 * `Follower` publishes them for `sessionId` as the real follower (`ConversationFollower`) publishes
 * what it read, and `show` and `connect` change what it publishes. The screen's own hooks read it;
 * only the reads behind the follower are skipped.
 */
export function standInFollower(sessionId: string, view: ConversationView, connection: SessionConnectionStatus = "live", mark?: WindowMark) {
  let current = { view, connection, mark, follow: (_response: Response) => {} };
  const tells = new Set<() => void>();
  const set = (next: Partial<typeof current>) => {
    current = { ...current, ...next };
    tells.forEach((tell) => tell());
  };
  const subscribe = (tell: () => void) => {
    tells.add(tell);
    return () => void tells.delete(tell);
  };
  function Follower(): null {
    const { conversations } = useAppClient();
    const read = useSyncExternalStore(subscribe, () => current);
    useEffect(() => conversations.publish(sessionId, read), [conversations, read]);
    return null;
  }
  return { Follower, show: (next: ConversationView) => set({ view: next }), connect: (next: SessionConnectionStatus) => set({ connection: next }) };
}

/** A teammate's look by its id alone, as the app draws one with no roster settings: for a panel's `lookOf`. */
export const lookById = (id: string) => lookOf({ id, name: id });
