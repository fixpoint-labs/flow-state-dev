/**
 * `sessionFeed`: one session followed without React. The feed is what a
 * board of workers or a task transcript reads, so each case holds it to a
 * promise such a view makes to the person looking at it:
 *
 * - what it shows is the history plus everything kept since, read on the
 *   client's one socket, never a connection per session;
 * - `live` is said only while reads land and push covers the session (or
 *   there is no push here); a socket that drops says `reconnecting` while its
 *   timer reads still land, a failed read says `lapsed`, and both recover by
 *   themselves;
 * - feeds of one session share one follow, whatever their filters, and
 *   `retry()` starts it over for every one of them;
 * - `runs` is only ever a whole set;
 * - an answer being written grows in place, and a finished answer is never
 *   replaced by a partial copy that arrives late.
 *
 * The transport is scripted at the client's `fetcher` seam, with a socket
 * double; the real host is `packages/node/test/session-feed.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutputItem, SessionChanges, SessionRun } from "@flow-state-dev/core/items";
import { createClient, sessionFeed, type ClientFetch, type SessionFeed } from "../src";
import { lastSessionFeed } from "../src/internal";

/** A socket double that opens, acknowledges each ticket and says its bus crosses, as a one-process host does. */
class FakeSocket {
  static all: FakeSocket[] = [];
  readonly sent: Array<{ type: string }> = [];
  private crossed = false;
  private readonly listeners: Record<string, Array<(event: unknown) => void>> = {};
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    setTimeout(() => this.emit("open", {}), 0);
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  send(data: string): void {
    const frame = JSON.parse(data) as { type: string };
    this.sent.push(frame);
    if (frame.type !== "subscribe") return;
    this.frame({ type: "subscribed" });
    if (!this.crossed) {
      this.crossed = true;
      this.frame({ type: "crossing", crosses: true });
    }
  }
  close(): void {
    this.emit("close", { code: 1000 });
  }
  frame(frame: unknown): void {
    this.emit("message", { data: JSON.stringify(frame) });
  }
  drop(): void {
    this.emit("close", { code: 1006 });
  }
  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners[type] ?? []) listener(event);
  }
}

/** A body that sends what the case pushes, and stays open until ended. */
function pipe() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    }
  });
  return {
    response: new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    send: (text: string) => controller.enqueue(new TextEncoder().encode(text))
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function message(requestId: string, id: string, text: string, ts: number, status = "completed"): OutputItem {
  return {
    id,
    type: "message",
    status,
    requestId,
    itemIndex: 0,
    ts,
    provenance: { blockName: "b", blockInstanceId: "b_1", phase: "main" },
    role: "assistant",
    content: [{ type: "output_text", text }]
  } as unknown as OutputItem;
}

const run = (id: string, at = 1_000): SessionRun => ({ id, parentSessionId: "s1", createdAt: at, updatedAt: at });

let sequence = 0;
const requestFrame = (type: string, data: Record<string, unknown>): string => {
  sequence += 1;
  const payload = { stream: "request", type, requestId: "req_2", sequence_number: sequence, ts: sequence, ...data };
  return `id: req_2:${sequence}\nevent: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
};

function snapshot(items: OutputItem[], at = 1_000) {
  return {
    sessionId: "s1",
    flowKind: "demo",
    at,
    sessionCreatedAt: 1,
    clientData: {},
    items,
    pagination: { offset: 0, limit: 100, total: items.length, hasMore: false, nextOffset: items.length }
  };
}

/** A paged history read over `all`, as the server answers one. */
function paged(all: OutputItem[], url: string, extra: Record<string, unknown> = {}) {
  const query = new URL(url, "http://x").searchParams;
  const offset = Number(query.get("offset") ?? 0);
  const limit = Number(query.get("limit") ?? 100);
  const items = all.slice(offset, offset + limit);
  const nextOffset = offset + items.length;
  return json({
    ...snapshot(items, 1_000),
    ...extra,
    pagination: { offset, limit, total: all.length, hasMore: nextOffset < all.length, nextOffset }
  });
}

function until(check: () => boolean, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() > deadline) return reject(new Error("condition never held"));
      setTimeout(tick, 5);
    };
    tick();
  });
}

const texts = (feed: SessionFeed): string[] =>
  feed.getSnapshot().items.map((item) => (item as unknown as { content: Array<{ text: string }> }).content[0].text);

const feeds: SessionFeed[] = [];
beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  for (const feed of feeds.splice(0)) feed.close();
  sequence = 0;
  vi.unstubAllGlobals();
});

type Answer = Partial<SessionChanges> | Response | (() => Response | Promise<Response>);

/**
 * A host whose state read and changes reads the case scripts. Each changes
 * read takes the next queued answer, or answers nothing new. `notify` sends
 * the session's notice on the socket.
 */
function host(state: (url: string) => Response | Promise<Response>, options: { push?: boolean } = {}) {
  const urls: string[] = [];
  const reads: string[] = [];
  const answers: Answer[] = [];
  let at = 1_000;
  const flags = { mintFails: false };
  const fetcher = (async (url: string, init?: RequestInit) => {
    urls.push(url);
    if (url.includes("/capabilities")) return json(options.push === false ? { userStream: false } : { userStream: false, push: { transport: "websocket" } });
    if (url.includes("/users/devuser/stream")) {
      if (flags.mintFails) return json({ error: "down" }, 503);
      const { topics } = JSON.parse(String(init?.body)) as { topics: unknown[] };
      return json({ transport: "websocket", ticket: `t${urls.length}`, path: "/users/devuser/stream", topics });
    }
    if (url.includes("/state")) return state(url);
    if (url.includes("/changes")) {
      reads.push(url);
      const next = answers.shift();
      if (next instanceof Response) return next;
      if (typeof next === "function") return next();
      at += 1;
      return json({ at, sessionCreatedAt: 1, items: [], runs: [], ...next });
    }
    return json({ error: "unexpected" }, 500);
  }) as ClientFetch;
  const client = createClient({ userId: "devuser", baseUrl: "http://host", fetcher });
  return {
    client,
    urls,
    reads,
    flags,
    /** The next changes read answers this. */
    answer: (next: Answer) => answers.push(next),
    /** The session's notice, on the socket the feed rides. */
    notify: (kind = "items") => FakeSocket.all.at(-1)!.frame({ type: "notice", topic: { scope: "session", id: "s1" }, kind }),
    socket: () => FakeSocket.all.at(-1)
  };
}

describe("sessionFeed", () => {
  it("shows the history, then reads the session from where that read began once the socket hears it, and says live", async () => {
    const h = host(() => json(snapshot([message("req_1", "m1", "earlier", 10)], 1_000)));
    h.answer({ items: [message("req_9", "m9", "from another tab", 1_002)], runs: [run("child_1")] });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);

    await until(() => feed.getSnapshot().items.length === 2);
    expect(feed.getSnapshot().state).toBe("live");
    expect(feed.getSnapshot().runs?.map((r) => r.id)).toEqual(["child_1"]);
    expect(texts(feed)).toEqual(["earlier", "from another tab"]);
    // The read starts where the history read began, for this session and no other that takes the id.
    expect(h.reads[0]).toBe("http://host/api/flows/sessions/s1/changes?since=1000&session_created_at=1");
    // Its first read waited for the socket to hear the session's topic.
    const order = h.urls.map((url) => (url.includes("/changes") ? "read" : url.includes("/users/devuser/stream") ? "mint" : "other"));
    expect(order.indexOf("mint")).toBeLessThan(order.indexOf("read"));
    expect(FakeSocket.all[0]!.sent[0]).toMatchObject({ type: "subscribe" });
  });

  it("reads again on the session's notice, handing back the floor and the open runs", async () => {
    const h = host(() => json(snapshot([])));
    h.answer({ at: 2_000, runs: [run("child_1"), run("child_2")] });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().runs?.length === 2);

    h.answer({ at: 3_000, items: [message("req_3", "m3", "new", 2_500)], runs: [run("child_2")] });
    h.notify("run");
    await until(() => feed.getSnapshot().runs?.length === 1);
    expect(texts(feed)).toEqual(["new"]);
    expect(h.reads[1]).toContain("since=2000");
    expect(new URL(h.reads[1]!).searchParams.get("open_runs")).toBe(JSON.stringify(["child_1", "child_2"]));
  });

  it("follows a run walk at once, page by page, and shows runs only once the set is whole", async () => {
    const h = host(() => json(snapshot([])));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    h.answer({ at: 2_000, runs: [run("a")], cursor: "c1" });
    h.answer(async () => {
      await held;
      return json({ at: 2_001, sessionCreatedAt: 1, items: [], runs: [run("b")], cursor: "c2" });
    });
    h.answer({ at: 2_002, runs: [run("c")] });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => h.reads.length === 2);
    // Page 1 is in; the set is not whole, so none is shown.
    expect(feed.getSnapshot().runs).toBeNull();
    release();
    await until(() => feed.getSnapshot().runs !== null);
    expect(feed.getSnapshot().runs?.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(h.reads[1]).toContain("cursor=c1");
    expect(h.reads[2]).toContain("cursor=c2");
  });

  it("starts a walk over when a page says it restarted, and keeps no page from before", async () => {
    const h = host(() => json(snapshot([])));
    h.answer({ at: 2_000, runs: [run("stale")], cursor: "c1" });
    h.answer({ at: 2_001, runs: [run("a")], cursor: "c2", restarted: true });
    h.answer({ at: 2_002, runs: [run("b")] });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().runs !== null);
    expect(feed.getSnapshot().runs?.map((r) => r.id)).toEqual(["a", "b"]);
  });

  // A walk given up hands back no run ids on the next read: the last whole set's ids, with a floor past
  // runs the walk never delivered, would have the server check only those ids, and the others stay missing.
  it("walks the runs again on the read after it gave up a walk, so a run the walk never delivered still shows", async () => {
    const h = host(() => json(snapshot([])));
    h.answer({ at: 2_000, runs: [run("a")] });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().runs?.length === 1);

    // Run b starts; the next read's walk restarts on every page, past its limit, and is given up.
    h.answer({ at: 3_000, runs: [run("a")], cursor: "c1" });
    for (let i = 0; i < 4; i++) h.answer({ at: 3_001 + i, runs: [run("a")], cursor: `c${i + 2}`, restarted: true });
    h.notify("run");
    await until(() => h.reads.length === 6);

    // As the route answers: handed ids, it checks those by key (b's record is older than the floor); none, it walks.
    h.answer(() => {
      const url = h.reads.at(-1)!;
      return json({ at: 4_000, sessionCreatedAt: 1, items: [], runs: url.includes("open_runs=") ? [run("a")] : [run("a"), run("b")] });
    });
    h.notify("items");
    await until(() => h.reads.length === 7);
    await until(() => feed.getSnapshot().runs?.length === 2, 3_000).catch(() => undefined);
    expect(feed.getSnapshot().runs?.map((r) => r.id)).toEqual(["a", "b"]);
  }, 20_000);

  it("starts a long session from its newest items, so a transcript opens on the latest work rather than its first page", async () => {
    const all = Array.from({ length: 250 }, (_, i) => message("req_1", `m${i}`, `n${i}`, 10 + i));
    const h = host((url) => paged(all, url));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);

    await until(() => h.reads.length === 1);
    const shown = texts(feed);
    expect(shown[shown.length - 1]).toBe("n249");
    expect(shown).not.toContain("n0");
    expect(h.reads[0]).toContain("since=1000");
  });

  it("loads earlier pages back to the session's first item, with no gap or duplicate, while live items keep arriving", async () => {
    // Over two pages: the thread opens on its newest 200, and *Load earlier* must reach the rest.
    const all = Array.from({ length: 450 }, (_, i) => message("req_1", `m${i}`, `n${i}`, 10 + i));
    let release: (() => void) | undefined;
    const h = host(async (url) => {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0);
      // Hold the first earlier read open, so a live item lands while it is out.
      if (offset === 50 && release === undefined) await new Promise<void>((resolve) => (release = resolve));
      return paged(all, url);
    });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => h.reads.length === 1);
    expect(feed.getSnapshot()).toMatchObject({ hasEarlier: true });
    expect(texts(feed)[0]).toBe("n250");

    const first = feed.loadEarlier();
    // A second press while the page is read shares the read rather than skipping a page.
    expect(feed.loadEarlier()).toBe(first);
    await until(() => release !== undefined);
    h.answer({ items: [message("req_2", "live", "live", 2_000)] });
    h.notify();
    await until(() => texts(feed).includes("live"));
    release!();
    await first;
    expect(feed.getSnapshot().hasEarlier).toBe(true);
    expect(texts(feed)[0]).toBe("n50");

    await feed.loadEarlier();
    expect(texts(feed)).toEqual([...all.map((_, i) => `n${i}`), "live"]);
    expect(feed.getSnapshot().hasEarlier).toBe(false);

    // Nothing earlier: no read.
    const reads = h.urls.length;
    await feed.loadEarlier();
    expect(h.urls).toHaveLength(reads);
  });

  it("keeps an answer being written as it streams when an earlier page holds an older copy of it", async () => {
    // The stored copy of an unfinished answer lags the send's own stream; loading earlier must not shrink it.
    const old = Array.from({ length: 250 }, (_, i) => message("req_1", `m${i}`, `n${i}`, 10 + i));
    const all = [...old, message("req_2", "a1", "Hel", 2_000, "in_progress")];
    const h = host((url) => paged(all, url));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => h.reads.length === 1);

    const response = pipe();
    feed.followResponse(response.response);
    response.send(requestFrame("request.created", { status: "in_progress" }));
    response.send(requestFrame("item.added", { item: message("req_2", "a1", "Hello live", 2_000, "in_progress") }));
    await until(() => texts(feed).at(-1) === "Hello live");

    await feed.loadEarlier();
    expect(texts(feed)[0]).toBe("n0");
    expect(texts(feed).at(-1)).toBe("Hello live");
  });

  it("starts over on the new session when the id was taken by another one before loading earlier", async () => {
    // Loading earlier from the old session's window into the new one's would show both sessions mixed.
    let created = 1;
    const old = Array.from({ length: 250 }, (_, i) => message("req_1", `m${i}`, `old${i}`, 10 + i));
    const fresh = [message("req_9", "f1", "new0", 5_000), message("req_9", "f2", "new1", 5_001)];
    const h = host((url) => paged(created === 1 ? old : fresh, url, { sessionCreatedAt: created }));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => h.reads.length === 1);
    expect(feed.getSnapshot().hasEarlier).toBe(true);

    created = 2;
    await feed.loadEarlier();
    await until(() => h.reads.length === 2);
    expect(texts(feed)).toEqual(["new0", "new1"]);
    expect(feed.getSnapshot().hasEarlier).toBe(false);
    // The new follow reads the session now under the id.
    expect(h.reads.at(-1)).toContain("session_created_at=2");
  });

  it("rejects a failed earlier read and leaves the feed as it was, so Load earlier can be pressed again", async () => {
    const all = Array.from({ length: 250 }, (_, i) => message("req_1", `m${i}`, `n${i}`, 10 + i));
    let failNext = false;
    const h = host((url) => {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0);
      if (offset === 0 && failNext) return json({ error: "down" }, 503);
      return paged(all, url);
    });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().state === "live");
    const before = feed.getSnapshot();

    failNext = true;
    await expect(feed.loadEarlier()).rejects.toThrow();
    expect(feed.getSnapshot()).toBe(before);

    failNext = false;
    await feed.loadEarlier();
    expect(texts(feed)[0]).toBe("n0");
  });

  it("says the history landed when an empty session's read settles, while the follow is still connecting", async () => {
    let answer!: (response: Response) => void;
    const h = host(() => new Promise<Response>((resolve) => (answer = resolve)));
    let release!: () => void;
    h.answer(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return json({ at: 2_000, sessionCreatedAt: 1, items: [], runs: [] });
    });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => answer !== undefined);
    expect(feed.getSnapshot()).toMatchObject({ items: [], historyLoaded: false, state: "connecting" });
    answer(json(snapshot([])));
    await until(() => h.reads.length === 1);
    expect(feed.getSnapshot()).toMatchObject({ items: [], historyLoaded: true, state: "connecting" });
    release();
    await until(() => feed.getSnapshot().state === "live");
  });

  it("says nothing is earlier when the whole session fits in the first read", async () => {
    const h = host(() => json(snapshot([message("req_1", "m1", "only", 10)])));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => h.reads.length === 1);
    expect(feed.getSnapshot().hasEarlier).toBe(false);
  });

  it(
    "says reconnecting while the socket is down and timer reads land, lapsed once a read fails, and live once both are back",
    async () => {
      const h = host(() => json(snapshot([])));
      const seen: string[] = [];
      const feed = sessionFeed(h.client, "s1");
      feeds.push(feed);
      feed.subscribe((s) => {
        if (seen[seen.length - 1] !== s.state) seen.push(s.state);
      });
      await until(() => feed.getSnapshot().state === "live");

      // The socket drops, and can't come back yet.
      h.flags.mintFails = true;
      h.socket()!.drop();
      await until(() => feed.getSnapshot().state === "reconnecting");
      // The timer reads still land: reconnecting, not lapsed.
      const landed = h.reads.length;
      await until(() => h.reads.length > landed);
      expect(feed.getSnapshot().state).toBe("reconnecting");

      // Now a read fails.
      h.answer(json({ error: "down" }, 503));
      await until(() => feed.getSnapshot().state === "lapsed");

      // Reads land again, then the socket is back.
      await until(() => feed.getSnapshot().state === "reconnecting");
      h.flags.mintFails = false;
      await until(() => feed.getSnapshot().state === "live");

      expect(seen).toEqual(["connecting", "live", "reconnecting", "lapsed", "reconnecting", "live"]);
    },
    30_000
  );

  it("reaches live at its first read on a host with no push, and never says connecting after", async () => {
    const h = host(() => json(snapshot([])), { push: false });
    const seen: string[] = [];
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    feed.subscribe((s) => {
      if (seen[seen.length - 1] !== s.state) seen.push(s.state);
    });
    const started = Date.now();
    await until(() => feed.getSnapshot().state === "live");
    // Not on the timer's first tick: at once.
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(FakeSocket.all).toEqual([]);
    h.answer({ items: [message("req_1", "m1", "on the timer", 2_000)] });
    await until(() => texts(feed).includes("on the timer"));
    expect(seen).toEqual(["connecting", "live"]);
  }, 15_000);

  it("says stopped, and keeps the history, when the session is not there for this caller", async () => {
    const h = host(() => json(snapshot([message("req_1", "m1", "earlier", 10)])));
    h.answer(json({ error: "not found" }, 404));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);

    await until(() => feed.getSnapshot().state === "stopped");
    expect(texts(feed)).toEqual(["earlier"]);
  });

  it("grows a sent answer in place, and keeps the finished copy over a partial one that arrives late", async () => {
    const h = host(() => json(snapshot([])));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().state === "live");

    const response = pipe();
    feed.followResponse(response.response);
    response.send(requestFrame("request.created", { status: "in_progress" }));
    response.send(requestFrame("item.added", { item: message("req_2", "a1", "Hel", 2_000, "in_progress") }));
    await until(() => texts(feed).join() === "Hel");
    expect(feed.getSnapshot().items[0].status).toBe("in_progress");

    // The follow reads the finished answer.
    h.answer({ items: [message("req_2", "a1", "Hello", 2_000)] });
    h.notify();
    await until(() => texts(feed).join() === "Hello");

    // The send's own stream, behind, sends a partial copy again: the finished one stays.
    response.send(requestFrame("item.updated", { item: message("req_2", "a1", "Hell", 2_000, "in_progress") }));
    response.send(requestFrame("request.completed", { status: "completed" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(texts(feed)).toEqual(["Hello"]);
    expect(feed.getSnapshot().items[0].status).toBe("completed");
  });

  it("reads the history again after a failure, saying what failed until a read lands", async () => {
    let reads = 0;
    const h = host(() => {
      reads += 1;
      return reads === 1 ? json({ error: "boom" }, 500) : json(snapshot([message("req_1", "m1", "earlier", 10)]));
    });
    const feed = sessionFeed(h.client, "s1", { retryMs: 10 });
    feeds.push(feed);

    await until(() => feed.getSnapshot().error !== null);
    expect(feed.getSnapshot().items).toEqual([]);
    await until(() => texts(feed).join() === "earlier");
    expect(feed.getSnapshot().error).toBeNull();
    expect(feed.getSnapshot().state).toBe("connecting");
  });

  it("backs off a failing history read and gives up after four retries, rather than poll a host that is down", async () => {
    const at: number[] = [];
    const h = host(() => {
      at.push(Date.now());
      return json({ error: "down" }, 503);
    });
    const feed = sessionFeed(h.client, "s1", { retryMs: 10 });
    feeds.push(feed);

    await until(() => feed.getSnapshot().state === "stopped");
    expect(feed.getSnapshot().error).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(at).toHaveLength(5);
    // Each wait is longer than the one before.
    const gaps = at.slice(1).map((t, i) => t - at[i]);
    expect(gaps[3]).toBeGreaterThan(gaps[0]);
    expect(h.reads).toHaveLength(0);
  });

  it("stops on close: the state says stopped, the socket's topic is let go, and no listener hears anything after", async () => {
    const h = host(() => json(snapshot([])));
    const feed = sessionFeed(h.client, "s1");
    await until(() => feed.getSnapshot().state === "live");

    const heard: string[] = [];
    feed.subscribe((s) => heard.push(s.state));
    feed.close();
    expect(feed.getSnapshot().state).toBe("stopped");
    expect(heard).toEqual(["stopped"]);

    // The last subscription on the client closed its socket: nothing more is read.
    const reads = h.reads.length;
    h.answer({ items: [message("req_9", "m9", "late", 1_002)] });
    await new Promise((resolve) => setTimeout(resolve, 1_300));
    expect(h.reads).toHaveLength(reads);
    expect(feed.getSnapshot().items).toEqual([]);
  });

  it("follows nothing when a listener closes the feed on the first history it hears", async () => {
    const h = host(() => json(snapshot([message("req_1", "m1", "earlier", 10)])));
    const feed = sessionFeed(h.client, "s1");
    feed.subscribe((s) => {
      if (s.items.length > 0) feed.close();
    });

    await until(() => feed.getSnapshot().state === "stopped");
    await new Promise((resolve) => setTimeout(resolve, 100));
    // A closed feed holds nothing the caller can no longer stop.
    expect(h.reads).toEqual([]);
    expect(FakeSocket.all.every((socket) => socket.sent.length === 0)).toBe(true);
  });

  it("shows a resumed gate's prompt once, as a fresh history read would, not the copy from before the resume", async () => {
    // A gate shows a prompt, then suspends. On resume it runs again and shows
    // the prompt under a new id. The person must see one prompt, not two.
    const gate = "req_1:root/step[0]:0";
    const owned = <T extends OutputItem>(item: T, itemIndex: number): T =>
      ({ ...item, itemIndex, provenance: { blockName: "gate", blockInstanceId: gate, phase: "main" } }) as T;
    const suspension = owned({ ...message("req_1", "su1", "", 11), type: "suspension", suspensionId: "s1", blockInstanceId: gate } as unknown as OutputItem, 1);
    const resume = owned({ ...message("req_1", "re1", "", 12), type: "suspension_resume", suspensionId: "s1" } as unknown as OutputItem, 2);
    const h = host(() => json(snapshot([owned(message("req_1", "p1", "approve?", 10), 0), suspension])));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().state === "live");
    expect(feed.getSnapshot().items.map((item) => item.id)).toEqual(["p1", "su1"]);

    h.answer({ items: [resume, owned(message("req_1", "p2", "approve?", 13), 3)] });
    h.notify();
    await until(() => feed.getSnapshot().items.some((item) => item.id === "p2"));
    expect(feed.getSnapshot().items.map((item) => item.id)).toEqual(["su1", "re1", "p2"]);
  });

  it("shows a resumed gate's prompt once under an item-type filter too, though the filter hides the resume markers", async () => {
    const gate = "req_1:root/step[0]:0";
    const owned = <T extends OutputItem>(item: T, itemIndex: number): T =>
      ({ ...item, itemIndex, provenance: { blockName: "gate", blockInstanceId: gate, phase: "main" } }) as T;
    const suspension = owned({ ...message("req_1", "su1", "", 11), type: "suspension", suspensionId: "s1", blockInstanceId: gate } as unknown as OutputItem, 1);
    const resume = owned({ ...message("req_1", "re1", "", 12), type: "suspension_resume", suspensionId: "s1" } as unknown as OutputItem, 2);
    const h = host(() => json(snapshot([owned(message("req_1", "p1", "approve?", 10), 0), suspension])));
    const feed = sessionFeed(h.client, "s1", { itemTypes: ["message"] });
    feeds.push(feed);
    await until(() => feed.getSnapshot().state === "live");
    expect(feed.getSnapshot().items.map((item) => item.id)).toEqual(["p1"]);

    h.answer({ items: [resume, owned(message("req_1", "p2", "approve?", 13), 3)] });
    h.notify();
    await until(() => feed.getSnapshot().items.some((item) => item.id === "p2"));
    expect(feed.getSnapshot().items.map((item) => item.id)).toEqual(["p2"]);
    // The markers are asked for, so the history read keeps them too.
    expect(h.urls.find((url) => url.includes("/state"))).toContain("suspension_resume");
  });

  it("keeps only the item types it was asked for, and no transient item", async () => {
    const transient = { ...message("req_1", "t1", "typing", 11), transient: true } as OutputItem;
    const status = { ...message("req_1", "st", "status", 12), type: "status" } as unknown as OutputItem;
    const h = host(() => json(snapshot([message("req_1", "m1", "earlier", 10), transient, status])));
    h.answer({ items: [{ ...status, id: "st2" } as OutputItem, message("req_1", "m2", "later", 13)] });
    const feed = sessionFeed(h.client, "s1", { itemTypes: ["message"] });
    feeds.push(feed);

    await until(() => texts(feed).includes("later"));
    expect(h.urls.find((url) => url.includes("/state"))).toContain("item_types=message");
    expect(texts(feed)).toEqual(["earlier", "later"]);
  });
});

// FIX-3517.
describe("sessionFeed, one dataType of data items", () => {
  it("asks for and keeps the named dataType only, live items too", async () => {
    const data = (id: string, dataType: string, ts: number) => ({ ...message("req_1", id, "", ts), type: "data", dataType, data: {} }) as unknown as OutputItem;
    const h = host(() => json(snapshot([data("card", "card", 10)])));
    h.answer({ items: [data("record2", "record", 12), data("card2", "card", 13)] });
    const feed = sessionFeed(h.client, "s1", { itemTypes: ["data:card"] });
    feeds.push(feed);
    await until(() => feed.getSnapshot().items.length === 2);
    expect(new URL(h.urls.find((url) => url.includes("/state"))!, "http://x").searchParams.get("item_types")?.split(",")).toContain("data:card");
    expect(feed.getSnapshot().items.map((item) => item.id)).toEqual(["card", "card2"]);
  });
});

// FIX-3078.
describe("sessionFeed, shared", () => {
  // A session deleted and made again under its id is another session: a feed that opens on the new one must not
  // ride a follow pinned to the old one, which the server now refuses, and which would stop every feed sharing it.
  it("follows the new session when a feed opens on a session made again under the same id", async () => {
    let incarnation = 1;
    const h = host(() => json({ ...snapshot([]), sessionCreatedAt: incarnation }));
    // As the route answers: a read that names another session under the id is refused.
    const answer = () => {
      const named = Number(new URL(h.reads.at(-1)!).searchParams.get("session_created_at"));
      return named === incarnation ? json({ at: 5_000 + h.reads.length, sessionCreatedAt: incarnation, items: [], runs: [] }) : json({ error: "not found" }, 404);
    };
    for (let i = 0; i < 40; i++) h.answer(answer);
    const old = sessionFeed(h.client, "s1");
    feeds.push(old);
    await until(() => old.getSnapshot().state === "live");

    incarnation = 2;
    const fresh = sessionFeed(h.client, "s1");
    feeds.push(fresh);
    await until(() => h.reads.some((url) => url.includes("session_created_at=2")));
    h.notify();
    await until(() => fresh.getSnapshot().state === "live" && old.getSnapshot().state === "live", 4_000).catch(() => undefined);
    expect([fresh.getSnapshot().state, old.getSnapshot().state]).toEqual(["live", "live"]);
    expect(h.reads.at(-1)).toContain("session_created_at=2");
  }, 20_000);

  it("gives two feeds of one session on one client one follow, and each its own filter and history", async () => {
    // A long session whose newest 200 items hold no review stop: the filtered feed's own history finds one.
    const all = [
      { ...message("req_0", "stop", "review me", 5), type: "review_stop" } as unknown as OutputItem,
      ...Array.from({ length: 250 }, (_, i) => message("req_1", `m${i}`, `n${i}`, 10 + i))
    ];
    const h = host((url) => {
      const types = new URL(url, "http://x").searchParams.get("item_types");
      return paged(types === null ? all : all.filter((item) => types.split(",").includes(item.type)), url);
    });
    const everything = sessionFeed(h.client, "s1");
    const stops = sessionFeed(h.client, "s1", { itemTypes: ["review_stop"] });
    feeds.push(everything, stops);
    await until(() => everything.getSnapshot().state === "live" && stops.getSnapshot().state === "live");
    expect(stops.getSnapshot().items.map((item) => item.id)).toEqual(["stop"]);
    expect(texts(everything).at(-1)).toBe("n249");

    h.answer({ items: [message("req_2", "m_new", "new", 3_000), { ...message("req_2", "stop2", "again", 3_001), type: "review_stop" } as unknown as OutputItem] });
    h.notify();
    await until(() => stops.getSnapshot().items.length === 2);
    expect(texts(everything)).toEqual(expect.arrayContaining(["new", "again"]));
    expect(texts(stops)).not.toContain("new");
    // One subscription to the session's topic, and one read per notice, not one per feed.
    const subscribes = FakeSocket.all.flatMap((socket) => socket.sent.filter((frame) => frame.type === "subscribe"));
    expect(subscribes).toHaveLength(1);
    expect(h.reads).toHaveLength(2);
    // The follow reads every type; each feed keeps its own.
    expect(h.reads.every((url) => !url.includes("item_types"))).toBe(true);
  });

  it("keeps the follow while one feed of it is open, and ends it with the last", async () => {
    const h = host(() => json(snapshot([])));
    const first = sessionFeed(h.client, "s1");
    const second = sessionFeed(h.client, "s1");
    await until(() => first.getSnapshot().state === "live" && second.getSnapshot().state === "live");
    first.close();
    h.answer({ items: [message("req_2", "m1", "still here", 2_000)] });
    h.notify();
    await until(() => texts(second).includes("still here"));
    second.close();
    expect(FakeSocket.all.at(-1)!.sent.at(-1)).toMatchObject({ type: "subscribe" });
  });

  it("restarts the follow and every feed's history on retry()", async () => {
    let historyReads = 0;
    const h = host(() => {
      historyReads += 1;
      return json(snapshot([message("req_1", "m1", `history ${historyReads}`, 10)]));
    });
    const a = sessionFeed(h.client, "s1");
    const b = sessionFeed(h.client, "s1", { itemTypes: ["message"] });
    feeds.push(a, b);
    await until(() => a.getSnapshot().state === "live" && b.getSnapshot().state === "live");
    expect(historyReads).toBe(2);
    const reads = h.reads.length;

    a.retry();
    expect(b.getSnapshot().state).toBe("connecting");
    await until(() => a.getSnapshot().state === "live" && b.getSnapshot().state === "live");
    expect(historyReads).toBe(4);
    expect(h.reads.length).toBeGreaterThan(reads);
  });

  it("reaches back to a joining feed's history when it began before the follow's floor", async () => {
    let at = 5_000;
    const h = host(() => json(snapshot([], at)));
    h.answer({ at: 6_000 });
    const first = sessionFeed(h.client, "s1");
    feeds.push(first);
    await until(() => first.getSnapshot().state === "live");
    expect(h.reads[0]).toContain("since=5000");

    at = 4_000;
    const late = sessionFeed(h.client, "s1", { itemTypes: ["message"] });
    feeds.push(late);
    await until(() => h.reads.length === 2);
    expect(h.reads[1]).toContain("since=4000");
  });

  it("shares nothing across two client objects", async () => {
    const one = host(() => json(snapshot([])));
    const two = host(() => json(snapshot([])));
    const a = sessionFeed(one.client, "s1");
    const b = sessionFeed(two.client, "s1");
    feeds.push(a, b);
    await until(() => one.reads.length === 1 && two.reads.length === 1);
  });
});

describe("lastSessionFeed", () => {
  const shown = (client: object, options = {}) => lastSessionFeed(client, "s1", options)?.items.map((item) => item.id);

  it("keeps what a closed feed showed, for a feed with the same filter and no other", async () => {
    const h = host(() => json(snapshot([message("req_1", "m1", "earlier", 10)])));
    h.answer({ items: [message("req_2", "m2", "since", 1_002)] });
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    expect(shown(h.client)).toBeUndefined();
    await until(() => feed.getSnapshot().items.length === 2);
    feed.close();
    expect(shown(h.client)).toEqual(["m1", "m2"]);
    expect(shown(h.client, { itemTypes: ["message"] })).toBeUndefined();
  });

  it("has nothing for a session that was empty: whether it still is waits for the read", async () => {
    const h = host(() => json(snapshot([])));
    const feed = sessionFeed(h.client, "s1");
    feeds.push(feed);
    await until(() => feed.getSnapshot().historyLoaded);
    feed.close();
    expect(shown(h.client)).toBeUndefined();
  });

  it("forgets a session that stopped being readable", async () => {
    let gone = false;
    const h = host(() => (gone ? json({ error: "gone" }, 404) : json(snapshot([message("req_1", "m1", "private", 10)]))));
    const first = sessionFeed(h.client, "s1");
    feeds.push(first);
    await until(() => first.getSnapshot().historyLoaded);
    first.close();
    gone = true;
    const second = sessionFeed(h.client, "s1", { retryMs: 10 });
    feeds.push(second);
    await until(() => second.getSnapshot().state === "stopped");
    second.close();
    expect(shown(h.client)).toBeUndefined();
  });
});
