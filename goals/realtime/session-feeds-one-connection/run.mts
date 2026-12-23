// FIX-3078.
/**
 * realtime › session feeds share one connection per client.
 *
 * Real `serve()` hosts on bound ports and real WebSocket clients (Node's
 * own). The viewer's fetcher is capped at six connections per origin, held
 * until a response body ends, as a browser's HTTP/1.1 pool is. Every
 * assertion reads what a feed showed (`getSnapshot()`), what a client's own
 * read returned, or what the host served and holds open.
 *
 *   a,b,c  12 sessions, then 40: every feed open, a view read sent after them
 *          answers under 1 s (a), each session's reply shows in its feed under
 *          2 s after it is saved (b), and the host holds at most one long-lived
 *          connection for the viewer (c).
 *   d      two feeds on one session, one filtered: after one write the host
 *          serves one follow read for the session and holds nothing for it,
 *          and the filtered feed shows its newest match from a 250-item
 *          session whose newest 200 items hold none.
 *   e      a reply saved between the socket's acknowledgement of the topic and
 *          the feed's first read shows exactly once.
 *   f      replies saved while the socket is dropped and while it re-mints show
 *          exactly once; the feed says `reconnecting`, never `lapsed`.
 *   g      a run stays in `runs` while it runs, through a read whose floor is past
 *          its record's last change, and leaves within 2 s of ending.
 *   h      on a host with `push: false`, a feed reaches `live` at its first
 *          read, shows a reply under 3 s, and never says `connecting` again.
 *   i      no single changes request reads more than a page of runs (counted at
 *          the store): five pages of run ids handed back, a replayed cursor, no floor.
 *   j      a feed whose run walk's cursor expired still ends with every open
 *          run, and never shows a partial set.
 *   k      in a quiet session with three pages of open runs, `runs` is whole
 *          within 2 s of the first read.
 *
 * Controls (each runs this file again with a patch applied as it loads):
 *   GOAL_CONTROL=floor-only-runs     the read ignores the open runs handed back: g must FAIL.
 *   GOAL_CONTROL=read-before-ack     the first read runs before the acknowledgement, and the
 *                                    acknowledgement reads nothing: e must FAIL.
 *   GOAL_CONTROL=no-push-as-lost     coverage says lost where push is unavailable: h must FAIL.
 *   GOAL_CONTROL=unpaged-open        a walk reads every run at once: i must FAIL.
 *   GOAL_CONTROL=truncate-on-expiry  an expired cursor answers what it has as complete: j must FAIL.
 *   GOAL_CONTROL=page-on-wake        the client reads one page and leaves the cursor: k must FAIL.
 * The session-stream control (feeds on a held stream) is this file run on the
 * parent of the change, `main`: see goal.md.
 *
 * Built on the goal DSL as one `.it`: the legs run in turn on shared hosts, and
 * each assertion keeps its tag (`a:within-1s`, …); a control must redden exactly
 * its own. `--list` prints the controls.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { z } from "zod";
import { defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { createClient, sessionFeed, type Client, type ClientFetch, type SessionFeed } from "@flow-state-dev/client";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { serve, type ServeHandle } from "@flow-state-dev/node";
import { crossingBus } from "../../lib/crossing-bus.mts";
import { type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

/** A browser's HTTP/1.1 connections per origin. */
const POOL = 6;
/** The runs one changes read answers at most (`SESSION_RUNS_PAGE`). */
const PAGE = 50;

const CHANGES = "packages/engine/src/routes/session-changes-routes.ts";
const PATCHES: Record<string, ModulePatch[]> = {
  "floor-only-runs": [{ module: CHANGES, from: String.raw`for \(const id of handed\) \{`, to: "for (const id of [] as string[]) {" }],
  // Both halves: a read before the acknowledgement alone is only an extra read, since the acknowledgement reads again.
  "read-before-ack": [
    { module: "packages/client/src/session-client/follow-session.ts", from: String.raw`readNow: false,`, to: "readNow: true," },
    { module: "packages/client/src/subscribe/push-hub.ts", from: String.raw`    touched\(added\);`, to: "    void added;" }
  ],
  "no-push-as-lost": [{ module: "packages/client/src/subscribe/push-hub.ts", from: String.raw`if \(mode === "none"\) return "unavailable";`, to: 'if (mode === "none") return "lost";' }],
  "unpaged-open": [{ module: CHANGES, from: String.raw`const limit = SESSION_RUNS_PAGE \+ overlap \+ 1;`, to: "const limit = 100_000;" }],
  "truncate-on-expiry": [
    {
      module: CHANGES,
      from: String.raw`const runs = await walkRuns\(scope, readCursor\(cursorParam, session, startedAt\), startedAt\);`,
      to: "const at = readCursor(cursorParam, session, startedAt); const runs = at === null ? { runs: [] } : await walkRuns(scope, at, startedAt);"
    }
  ],
  "page-on-wake": [{ module: "packages/client/src/session-client/follow-session.ts", from: String.raw`while \(cursor !== undefined\) \{`, to: "while (cursor !== undefined && restarts < 0) {" }]
};

/** The assertions each control must redden, and the co-failures it may also turn red. */
const CONTROLS: Record<string, { mustFail: string[]; alsoRed?: string[] }> = {
  "floor-only-runs": { mustFail: ["g:run-ends"] },
  // With nothing read at the acknowledgement, the reconnect's replies are lost too.
  "read-before-ack": { mustFail: ["e:handover"], alsoRed: ["f:reconnect"] },
  "no-push-as-lost": { mustFail: ["h:no-push-live"] },
  "unpaged-open": { mustFail: ["i:no-widening"] },
  "truncate-on-expiry": { mustFail: ["j:resync-after-expiry"] },
  // The expiry leg follows the same cursor, so it is left on one page too.
  "page-on-wake": { mustFail: ["k:quiet-paging"], alsoRed: ["j:resync-after-expiry"] }
};

// ---------------------------------------------------------------------------
// Observing the sockets and the host (taps only: nothing here changes what a client does)
// ---------------------------------------------------------------------------

type Tap = { url: string; frames: Array<{ type: string }> };
const taps: Tap[] = [];
const NativeWebSocket = globalThis.WebSocket;
globalThis.WebSocket = class TappedWebSocket extends NativeWebSocket {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(url, protocols);
    const tap: Tap = { url: String(url), frames: [] };
    taps.push(tap);
    this.addEventListener("message", (event) => tap.frames.push(JSON.parse(String(event.data)) as Tap["frames"][number]));
  }
} as typeof WebSocket;

// ---------------------------------------------------------------------------
// The app: say a line, fill a long session, and start background runs held until released
// ---------------------------------------------------------------------------

/** Each held run's release, by its key. */
const releases = new Map<string, () => void>();

function chatFlow() {
  const say = handler({
    name: "feeds-say",
    execute: async (input, ctx) => {
      ctx.emit.message((input as { text: string }).text);
      return {};
    }
  });
  // `matches` data records first, then `lines` messages: the newest `lines` items hold no record.
  const fill = handler({
    name: "feeds-fill",
    execute: async (input, ctx) => {
      const { matches, lines } = input as { matches: number; lines: number };
      for (let n = 1; n <= matches; n++) ctx.emit.data("review-stop", { n });
      for (let n = 1; n <= lines; n++) ctx.emit.message(`line ${n}`);
      return {};
    }
  });
  const work = handler({
    name: "feeds-work",
    execute: async (input) => {
      await new Promise<void>((resolve) => releases.set((input as { key: string }).key, resolve));
      return {};
    }
  });
  return defineFlow({
    kind: "chat",
    actions: {
      say: { inputSchema: z.object({ text: z.string() }), block: say },
      fill: { inputSchema: z.object({ matches: z.number(), lines: z.number() }), block: fill },
      spawn: {
        block: dispatcher({
          name: "feeds-spawn",
          action: "work",
          inputSchema: z.object({ key: z.string() }),
          session: { key: (input: { key: string }) => input.key },
          payload: (input: { key: string }) => ({ key: input.key })
        })
      }
    },
    internal: { actions: { work: { block: work } } }
  })();
}

/** Bearer token → user. */
const tokens = new Map<string, string>([["tok-alice", "alice"]]);

type Host = {
  handle: ServeHandle;
  base: string;
  stores: StoreRegistry;
  /** Each HTTP request the host has open now, with when it arrived. */
  open: Map<IncomingMessage, { url: string; since: number }>;
  /** Every request path the host was sent, in order. */
  served: string[];
  /** Each upgraded socket the host holds, and whether it has closed. */
  sockets: Array<{ socket: Duplex; closed: boolean }>;
  /** Run rows the session store answered while counting is on: listed, and read by key. */
  rows: { on: boolean; listed: number; got: number };
};

async function host(options: { push?: boolean } = {}): Promise<Host> {
  const rows = { on: false, listed: 0, got: 0 };
  const base = { ...createInMemoryStores(), bus: crossingBus() } as StoreRegistry;
  // Counts the session rows each read answers: a tap on the store, changing nothing it answers.
  const session = new Proxy(base.session, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (key === "list" && typeof value === "function") {
        return async (...args: unknown[]) => {
          const answer = (await (value as (...a: unknown[]) => Promise<unknown[]>).apply(target, args)) ?? [];
          if (rows.on) rows.listed += answer.length;
          return answer;
        };
      }
      if (key === "get" && typeof value === "function") {
        return async (...args: unknown[]) => {
          const answer = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          // A run read by key: a child session. The read's own session (read twice, before and after) is not a run.
          if (rows.on && (answer as { parentSessionId?: string } | undefined)?.parentSessionId != null) rows.got += 1;
          return answer;
        };
      }
      return value;
    }
  });
  const stores = { ...base, session } as StoreRegistry;
  const registry = createFlowRegistry();
  registry.register(chatFlow());
  const router = createFlowApiRouter({
    registry,
    stores,
    staleSweepIntervalMs: 0,
    resolvePrincipal: (context) => {
      const user = tokens.get((context.request?.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
      return user === undefined ? null : { userId: user, orgId: "acme" };
    }
  });
  const handle = await serve(router, {
    port: 0,
    host: "127.0.0.1",
    handleSignals: false,
    shutdownGraceMs: 200,
    ...(options.push !== undefined ? { push: options.push } : {})
  });
  const on: Host = { handle, base: `http://127.0.0.1:${handle.port}`, stores, open: new Map(), served: [], sockets: [], rows };
  handle.server.on("request", (req: IncomingMessage) => {
    on.served.push(req.url ?? "");
    on.open.set(req, { url: req.url ?? "", since: Date.now() });
    req.socket.once("close", () => on.open.delete(req));
    req.once("close", () => {
      // A response ends when its socket is done with it: close fires once the body is sent.
      setTimeout(() => on.open.delete(req), 0);
    });
  });
  handle.server.on("upgrade", (_req: IncomingMessage, socket: Duplex) => {
    const entry = { socket, closed: false };
    on.sockets.push(entry);
    socket.once("close", () => (entry.closed = true));
  });
  return on;
}

/** Long-lived connections the host holds now: requests open over a second, and upgraded sockets still open. */
function held(on: Host, urlPart = ""): { requests: string[]; sockets: number } {
  const now = Date.now();
  const requests = [...on.open.values()].filter((r) => now - r.since > 1_000 && r.url.includes(urlPart)).map((r) => r.url);
  return { requests, sockets: on.sockets.filter((s) => !s.closed).length };
}

const auth = (init?: RequestInit): RequestInit => ({ ...init, headers: { ...(init?.headers as Record<string, string>), authorization: "Bearer tok-alice" } });

/**
 * A browser tab's fetch: at most six connections to the origin, each held
 * from the request until its body ends or is cancelled. `hold` delays a
 * request before it is sent, for a leg that times a write off one.
 */
function cappedFetch(hold?: (url: string) => Promise<void> | undefined): ClientFetch {
  let active = 0;
  const waiting: Array<() => void> = [];
  const acquire = async (): Promise<void> => {
    if (active < POOL) {
      active += 1;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next !== undefined) next();
    else active -= 1;
  };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    await hold?.(url);
    await acquire();
    let freed = false;
    const free = (): void => {
      if (freed) return;
      freed = true;
      release();
    };
    let response: Response;
    try {
      response = await fetch(input, auth(init));
    } catch (error) {
      free();
      throw error;
    }
    if (response.body === null) {
      free();
      return response;
    }
    const reader = response.body.getReader();
    init?.signal?.addEventListener("abort", free, { once: true });
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await reader.read();
          if (done) {
            free();
            controller.close();
          } else controller.enqueue(value);
        } catch (error) {
          free();
          controller.error(error);
        }
      },
      cancel(reason) {
        free();
        return reader.cancel(reason);
      }
    });
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  }) as ClientFetch;
}

/** The writer: another person's client, on its own connections. */
function writer(on: Host): Client {
  return createClient({ userId: "alice", baseUrl: on.base, fetcher: ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, auth(init))) as ClientFetch });
}

/** The viewer: a browser tab, capped at six connections. */
function viewer(on: Host, hold?: (url: string) => Promise<void> | undefined): Client {
  return createClient({ userId: "alice", baseUrl: on.base, fetcher: cappedFetch(hold) });
}

async function newSession(fsd: Client): Promise<string> {
  return (await fsd.flow("chat").createSession()).id;
}

/** Run `action` in `sessionId` and return when its request is saved finished, read off the host's store. */
async function act(fsd: Client, on: Host, sessionId: string, action: string, input: Record<string, unknown>): Promise<number> {
  const sent = await fsd.flow("chat").send(action, input, { sessionId });
  const deadline = Date.now() + 10_000;
  for (;;) {
    const record = await on.stores.request.get(sent.id);
    if (record !== undefined && record.status !== "in_progress") return Date.now();
    if (Date.now() > deadline) throw new Error(`setup: request ${sent.id} never finished`);
    await delay(5);
  }
}

/** Start `count` background runs under `sessionId`, and return when every one is running. */
async function spawnRuns(fsd: Client, on: Host, sessionId: string, prefix: string, count: number): Promise<string[]> {
  const keys = Array.from({ length: count }, (_, n) => `${prefix}-${n}`);
  for (const key of keys) await fsd.flow("chat").send("spawn", { key }, { sessionId });
  const ok = await until(() => keys.every((key) => releases.has(key)), 20_000);
  if (!ok) throw new Error(`setup: ${keys.filter((key) => !releases.has(key)).length} of ${count} runs never started`);
  return keys;
}

/** A feed, with every state it reported and every snapshot it showed, stamped. */
type Watched = { feed: SessionFeed; states: string[]; runs: Array<number | null>; shown(text: string): number | undefined; count(id: string): number; close(): void };

function watchFeed(fsd: Client, sessionId: string, itemTypes?: string[]): Watched {
  const feed = sessionFeed(fsd, sessionId, itemTypes === undefined ? {} : { itemTypes });
  const states: string[] = [];
  const runs: Array<number | null> = [];
  const firstShown = new Map<string, number>();
  const note = (): void => {
    const snapshot = feed.getSnapshot();
    if (states.at(-1) !== snapshot.state) states.push(snapshot.state);
    const count = snapshot.runs === null ? null : snapshot.runs.length;
    if (runs.length === 0 || runs.at(-1) !== count) runs.push(count);
    for (const item of snapshot.items) {
      const text = textOf(item);
      if (text !== undefined && !firstShown.has(text)) firstShown.set(text, Date.now());
    }
  };
  const stop = feed.subscribe(note);
  note();
  return {
    feed,
    states,
    runs,
    shown: (text) => firstShown.get(text),
    count: (id) => feed.getSnapshot().items.filter((item) => item.id === id).length,
    close: () => {
      stop();
      feed.close();
    }
  };
}

function textOf(item: unknown): string | undefined {
  const content = (item as { content?: Array<{ text?: string }> }).content;
  return content?.[0]?.text;
}

async function until(check: () => boolean, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (!check()) {
    if (Date.now() > deadline) return false;
    await delay(10);
  }
  return true;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A read that may never answer: its time, or `undefined` past `withinMs`. */
async function timed<T>(read: Promise<T>, withinMs: number): Promise<number | undefined> {
  const started = Date.now();
  const answered = await Promise.race([read.then(() => true, () => true), delay(withinMs).then(() => false)]);
  return answered ? Date.now() - started : undefined;
}

// ---------------------------------------------------------------------------
// The legs
// ---------------------------------------------------------------------------

const declared = goal("realtime › session feeds share one connection per client", { model: "n/a" });
for (const [name, grade] of Object.entries(CONTROLS)) declared.control(name, { patches: PATCHES[name]!, ...grade });
await declared.it("a client's session feeds share one connection", async (ctx) => {
  const { fail, over } = ctx;
  const evidence: string[] = [];
  const hosts: Host[] = [];
  const feeds: Watched[] = [];
  const closeAll = (): void => feeds.splice(0).forEach((w) => w.close());
  try {
    // a, b, c · twelve sessions, then forty, on one tab.
    for (const count of [12, 40]) {
      const on = await host();
      hosts.push(on);
      const tab1 = writer(on);
      const tab2 = viewer(on);
      const sessions: string[] = [];
      for (let n = 0; n < count; n++) sessions.push(await newSession(tab1));
      const watched = sessions.map((id) => watchFeed(tab2, id));
      feeds.push(...watched);
      const allLive = await until(() => watched.every((w) => w.feed.getSnapshot().state === "live"), 15_000);
      const live = watched.filter((w) => w.feed.getSnapshot().state === "live").length;
      over(`a:read-answers · ${count} feeds live before the read`, watched.filter((w) => w.feed.getSnapshot().state === "live"));
      if (!allLive) fail("a:read-answers", `only ${live} of ${count} feeds were live within 15 s`);

      const answered = await timed(tab2.sessions.get(sessions[0]!), 5_000);
      if (answered === undefined) fail("a:read-answers", `with ${count} feeds open, a view read never answered within 5 s`);
      else if (answered >= 1_000) fail("a:read-answers", `with ${count} feeds open, a view read answered in ${answered} ms (bound 1000)`);
      else evidence.push(`a(${count}): view read answered in ${answered} ms`);

      const latencies: number[] = [];
      const missing: string[] = [];
      await Promise.all(
        sessions.map(async (id, n) => {
          const text = `reply ${n} of ${count}`;
          const saved = await act(tab1, on, id, "say", { text });
          await until(() => watched[n]!.shown(text) !== undefined, 4_000);
          const shown = watched[n]!.shown(text);
          if (shown === undefined) missing.push(text);
          else latencies.push(Math.max(0, shown - saved));
        })
      );
      const graded = over(`b:replies-live · ${count} replies shown`, latencies);
      if (missing.length > 0) fail("b:replies-live", `${missing.length} of ${count} replies never showed within 4 s`);
      const slow = graded.filter((ms) => ms >= 2_000);
      if (slow.length > 0) fail("b:replies-live", `${slow.length} of ${count} replies showed after 2000 ms (slowest ${Math.max(...slow)} ms)`);
      else if (graded.length === count) evidence.push(`b(${count}): replies shown in at most ${Math.max(...graded)} ms`);

      await delay(1_500);
      const holding = held(on);
      const total = holding.requests.length + holding.sockets;
      over(`c:held · connections the host holds for the tab`, [...holding.requests, ...Array.from({ length: holding.sockets }, () => "socket")], { emptyIs: "nothing held, not even the socket" });
      if (total > 1) fail("c:held", `the host holds ${total} long-lived connections with ${count} feeds (${holding.sockets} sockets, ${holding.requests.length} requests: ${holding.requests.slice(0, 3).join(", ")})`);
      else evidence.push(`c(${count}): ${total} held (${holding.sockets} socket)`);
      closeAll();
    }

    // d · two feeds on one session, one filtered, share one follow.
    {
      const on = await host();
      hosts.push(on);
      const tab1 = writer(on);
      const tab2 = viewer(on);
      const id = await newSession(tab1);
      await act(tab1, on, id, "fill", { matches: 50, lines: 200 });
      const all = watchFeed(tab2, id);
      const stops = watchFeed(tab2, id, ["data"]);
      feeds.push(all, stops);
      await until(() => all.feed.getSnapshot().state === "live" && stops.feed.getSnapshot().state === "live", 10_000);
      const newest = await until(() => stops.feed.getSnapshot().items.some((item) => (item as { value?: { n?: number } }).value?.n === 50), 5_000);
      const stopItems = stops.feed.getSnapshot().items;
      over("d:shared · the filtered feed's items", stopItems);
      if (!newest) fail("d:shared", `the filtered feed never showed its newest match (it shows ${stopItems.length} items)`);
      await delay(1_200);
      const before = on.served.length;
      await act(tab1, on, id, "say", { text: "one write" });
      await until(() => all.shown("one write") !== undefined, 3_000);
      await delay(1_500);
      const reads = on.served.slice(before).filter((url) => url.includes(`/sessions/${encodeURIComponent(id)}/`) && /\/(changes|stream)/.test(url));
      over("d:shared · follow reads after one write", reads, { emptyIs: "no read woke: the write never reached the session" });
      const holding = held(on, encodeURIComponent(id)).requests;
      if (reads.length !== 1 || holding.length > 0) fail("d:shared", `one write made ${reads.length} follow reads and the host holds ${holding.length} for the session (want 1 and 0)`);
      else if (newest) evidence.push("d: one follow read per write for two feeds, none held; filtered feed shows its newest match");
      closeAll();
    }

    // e · a reply saved between the acknowledgement and the first read shows exactly once.
    {
      const on = await host();
      hosts.push(on);
      const tab1 = writer(on);
      const id = await newSession(tab1);
      await act(tab1, on, id, "say", { text: "before" });
      let wrote: Promise<number> | undefined;
      // The mint is held until the reply is saved: it lands after every read made before the ticket, and before the ack.
      const tab2 = viewer(on, (url) => {
        if (!url.includes("/users/alice/stream") || wrote !== undefined) return undefined;
        wrote = (async () => {
          await until(() => on.served.some((served) => served.includes("/changes")), 300);
          return act(tab1, on, id, "say", { text: "handover" });
        })();
        return wrote.then(() => undefined);
      });
      const w = watchFeed(tab2, id);
      feeds.push(w);
      await until(() => w.shown("handover") !== undefined, 8_000);
      const copies = w.feed.getSnapshot().items.filter((item) => textOf(item) === "handover");
      over("e:handover · copies of the reply shown", copies);
      if (wrote === undefined) fail("e:handover", "the socket never minted, so the leg can't time its write");
      else if (copies.length !== 1) fail("e:handover", `the reply saved before the acknowledgement shows ${copies.length} times (want exactly 1)`);
      else evidence.push("e: the handover reply shows once");
      closeAll();
    }

    // f · a dropped socket: reconnecting while timer reads land, and nothing lost or repeated.
    {
      const on = await host();
      hosts.push(on);
      const tab1 = writer(on);
      const id = await newSession(tab1);
      let mints = 0;
      let duringMint: Promise<number> | undefined;
      const tab2 = viewer(on, (url) => {
        if (!url.includes("/users/alice/stream")) return undefined;
        mints += 1;
        // The re-mint after the drop is held until a reply is saved: it lands while the socket re-mints.
        if (mints !== 2) return undefined;
        duringMint = act(tab1, on, id, "say", { text: "while it re-mints" });
        return duringMint.then(() => undefined);
      });
      const w = watchFeed(tab2, id);
      feeds.push(w);
      await until(() => w.feed.getSnapshot().state === "live", 10_000);
      const statesBefore = w.states.length;
      for (const entry of on.sockets.filter((s) => !s.closed)) entry.socket.destroy();
      await act(tab1, on, id, "say", { text: "while it is dropped" });
      await until(() => w.shown("while it is dropped") !== undefined && w.shown("while it re-mints") !== undefined, 15_000);
      await until(() => w.feed.getSnapshot().state === "live", 10_000);
      const states = w.states.slice(statesBefore);
      const items = w.feed.getSnapshot().items;
      const copies = ["while it is dropped", "while it re-mints"].map((text) => items.filter((item) => textOf(item) === text).length);
      over("f:reconnect · states after the drop", states);
      if (copies.some((n) => n !== 1)) fail("f:reconnect", `the replies show ${copies.join(" and ")} times (want 1 and 1)`);
      if (!states.includes("reconnecting")) fail("f:reconnect", `the feed never said reconnecting after the drop (${states.join(" → ")})`);
      if (states.includes("lapsed")) fail("f:reconnect", `the feed said lapsed while its reads landed (${states.join(" → ")})`);
      if (mints < 2) fail("f:reconnect", "the socket never re-minted, so the leg can't tell");
      if (copies.every((n) => n === 1) && states.includes("reconnecting") && !states.includes("lapsed")) evidence.push(`f: ${states.join(" → ")}; each reply once`);
      closeAll();
    }

    // g · a run stays while it runs, even once no floor finds its record, and leaves within 2 s of ending.
    {
      const on = await host();
      hosts.push(on);
      const tab1 = writer(on);
      const tab2 = viewer(on);
      const id = await newSession(tab1);
      const w = watchFeed(tab2, id);
      feeds.push(w);
      await until(() => w.feed.getSnapshot().state === "live", 10_000);
      const [key] = await spawnRuns(tab1, on, id, "g", 1);
      const listed = await until(() => (w.feed.getSnapshot().runs?.length ?? 0) === 1, 5_000);
      if (!listed) fail("g:run-ends", "the run never showed in runs");
      // A write in the session wakes a read while the run runs: the run must still be there after it.
      await act(tab1, on, id, "say", { text: "still running" });
      await until(() => w.shown("still running") !== undefined, 4_000);
      await delay(1_200);
      const stillThere = w.feed.getSnapshot().runs?.length ?? 0;
      if (stillThere !== 1) fail("g:run-ends", `a read while the run runs left ${stillThere} runs (want 1)`);
      // A write in the session touches its runs' records too. Past the read's overlap (5 s), a read with no
      // write (a reconnect's) moves the floor past the run's record, so the read after it finds the run only
      // by the ids handed back.
      await delay(6_000);
      for (let n = 0; n < 2; n++) {
        for (const entry of on.sockets.filter((s) => !s.closed)) entry.socket.destroy();
        await until(() => w.feed.getSnapshot().state === "reconnecting", 5_000);
        await until(() => w.feed.getSnapshot().state === "live", 10_000);
        await delay(1_200);
      }
      const pastFloor = w.feed.getSnapshot().runs?.length ?? 0;
      if (pastFloor !== 1) fail("g:run-ends", `a read past the run's last change left ${pastFloor} runs while it runs (want 1)`);
      const ended = Date.now();
      releases.get(key!)!();
      const left = await until(() => w.feed.getSnapshot().runs?.length === 0, 4_000);
      const took = Date.now() - ended;
      over("g:run-ends · runs counts the feed showed", w.runs);
      if (!left || took >= 2_000) fail("g:run-ends", `the ended run ${left ? `left runs after ${took} ms` : "never left runs within 4 s"} (bound 2000)`);
      else if (listed && stillThere === 1 && pastFloor === 1) evidence.push(`g: the run stayed through a read past its last change, and left ${took} ms after it ended`);
      closeAll();
    }

    // h · no push: live at the first read, a reply under 3 s, never connecting again.
    {
      const on = await host({ push: false });
      hosts.push(on);
      const tab1 = writer(on);
      const tab2 = viewer(on);
      const id = await newSession(tab1);
      const w = watchFeed(tab2, id);
      feeds.push(w);
      const live = await until(() => w.feed.getSnapshot().state === "live", 8_000);
      const saved = await act(tab1, on, id, "say", { text: "no push" });
      await until(() => w.shown("no push") !== undefined, 5_000);
      const shown = w.shown("no push");
      const afterLive = w.states.slice(w.states.indexOf("live") + 1);
      over("h:no-push-live · states", w.states);
      if (!live) fail("h:no-push-live", `the feed never reached live (${w.states.join(" → ")})`);
      if (shown === undefined || shown - saved >= 3_000) fail("h:no-push-live", `the reply ${shown === undefined ? "never showed" : `showed ${shown - saved} ms after saved`} (bound 3000)`);
      if (live && afterLive.includes("connecting")) fail("h:no-push-live", `the feed said connecting after live (${w.states.join(" → ")})`);
      if (live && shown !== undefined && shown - saved < 3_000 && !afterLive.includes("connecting")) evidence.push(`h: live at the first read; reply ${shown - saved} ms`);
      closeAll();
    }

    // i, j, k · three pages of open runs.
    {
      const on = await host();
      hosts.push(on);
      const tab1 = writer(on);
      const id = await newSession(tab1);
      const keys = await spawnRuns(tab1, on, id, "ijk", PAGE * 3);
      const sid = encodeURIComponent(id);
      const read = async (query: string): Promise<{ rows: number; body: { runs: unknown[]; cursor?: string; at: number } }> => {
        on.rows.listed = 0;
        on.rows.got = 0;
        on.rows.on = true;
        try {
          const response = await fetch(`${on.base}/api/flows/sessions/${sid}/changes${query}`, auth());
          if (!response.ok) throw new Error(`setup: changes read answered ${response.status}`);
          return { rows: on.rows.listed + on.rows.got, body: (await response.json()) as { runs: unknown[]; cursor?: string; at: number } };
        } finally {
          on.rows.on = false;
        }
      };

      // i · counted at the store, one request at a time. The bound: a page, one overlap row and one look-ahead row.
      {
        const bound = PAGE + 2;
        const open = await read("");
        const childIds = (await on.stores.session.list({ parentage: { parentOf: id } })).map((child) => child.id);
        const handed = Array.from({ length: PAGE * 5 }, (_, n) => childIds[n % childIds.length]!).map((child, n) => (n < childIds.length ? child : `${child}-x${n}`));
        const fivePages = await read(`?since=${open.body.at}&open_runs=${encodeURIComponent(JSON.stringify(handed))}`);
        const cursor = open.body.cursor;
        const replayed = cursor === undefined ? undefined : [await read(`?cursor=${encodeURIComponent(cursor)}`), await read(`?cursor=${encodeURIComponent(cursor)}`)];
        const counted = [
          ["no floor", open.rows],
          ["five pages of run ids", fivePages.rows],
          ...(replayed ?? []).map((r, n) => [`replayed cursor ${n + 1}`, r.rows] as const)
        ] as Array<readonly [string, number]>;
        over("i:no-widening · rows read per request", counted);
        if (cursor === undefined) fail("i:no-widening", "a read with no floor over three pages of runs handed back no cursor");
        const wide = counted.filter(([, rows]) => rows > bound);
        if (wide.length > 0) fail("i:no-widening", `${wide.map(([what, rows]) => `${what} read ${rows} rows`).join(", ")} (bound ${bound})`);
        else if (cursor !== undefined) evidence.push(`i: rows per request ${counted.map(([what, rows]) => `${what} ${rows}`).join(", ")} (bound ${bound})`);
      }

      // k · a quiet session: runs whole within 2 s of the first read.
      {
        const tab2 = viewer(on);
        const before = on.served.length;
        const w = watchFeed(tab2, id);
        feeds.push(w);
        await until(() => on.served.slice(before).some((url) => url.includes("/changes")), 5_000);
        const first = Date.now();
        const whole = await until(() => w.feed.getSnapshot().runs?.length === keys.length, 4_000);
        const took = Date.now() - first;
        const partial = w.runs.filter((n) => n !== null && n !== keys.length);
        over("k:quiet-paging · runs counts the feed showed", w.runs);
        if (!whole || took >= 2_000) fail("k:quiet-paging", `runs ${whole ? `was whole after ${took} ms` : `never whole within 4 s (shown: ${w.runs.join(", ")})`} (bound 2000)`);
        if (partial.length > 0) fail("k:quiet-paging", `the feed showed a partial run set (${partial.join(", ")} of ${keys.length})`);
        if (whole && took < 2_000 && partial.length === 0) evidence.push(`k: ${keys.length} runs whole ${took} ms after the first read`);
        closeAll();
      }

      // j · the walk's cursor expires before its next page: the feed walks again, and never shows a partial set.
      // The cursor's lifetime is shortened in the host's own module (the same instance `serve()` runs).
      const changesRoute = await import("../../../packages/engine/src/routes/session-changes-routes.ts").catch(() => undefined);
      if (changesRoute === undefined) fail("j:resync-after-expiry", "this tree has no changes read to shorten a cursor on");
      else {
        const limits = changesRoute.SESSION_CHANGES_LIMITS;
        const ttl = limits.cursorTtlMs;
        limits.cursorTtlMs = 200;
        try {
          let delayed = false;
          const tab2 = viewer(on, (url) => {
            if (delayed || !url.includes("cursor=")) return undefined;
            delayed = true;
            return delay(400);
          });
          const w = watchFeed(tab2, id);
          feeds.push(w);
          const whole = await until(() => w.feed.getSnapshot().runs?.length === keys.length, 8_000);
          await delay(500);
          const partial = w.runs.filter((n) => n !== null && n !== keys.length);
          over("j:resync-after-expiry · runs counts the feed showed", w.runs);
          if (!delayed) fail("j:resync-after-expiry", "the feed never followed a cursor, so the leg can't tell");
          if (!whole) fail("j:resync-after-expiry", `runs never held all ${keys.length} open runs (shown: ${w.runs.join(", ")})`);
          if (partial.length > 0) fail("j:resync-after-expiry", `the feed showed a partial run set (${partial.join(", ")} of ${keys.length})`);
          if (delayed && whole && partial.length === 0) evidence.push(`j: after an expired cursor, runs whole (${keys.length}), never partial`);
          closeAll();
        } finally {
          limits.cursorTtlMs = ttl;
        }
      }
      for (const key of keys) releases.get(key)?.();
    }
  } finally {
    closeAll();
    for (const release of releases.values()) release();
    await Promise.all(hosts.map((h) => h.handle.close()));
  }
  ctx.evidence(evidence.join(" · "));
}).run();
