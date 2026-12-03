// @vitest-environment happy-dom
/**
 * A thread is followed, not re-read: the history once, then each new item
 * read on the session's notice. A pane open on a long session used to read
 * every item again every 1.5 seconds; one that hears the notice on the
 * client's one push socket shows a reply as soon as it is stored, reads only
 * what changed, and holds no connection of its own.
 */
import { cleanup, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient, type ClientFetch } from "@flow-state-dev/client";
import { AppProvider, useApp, useThread, type ThreadView } from "../src/app";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const message = (id: string, role: string, text: string, ts: number) => ({
  id,
  type: "message",
  status: "completed",
  requestId: `req_${id}`,
  itemIndex: 0,
  ts,
  role,
  content: [{ type: "output_text", text }],
});

/** A push socket double: it opens, acknowledges each ticket, and says its bus crosses, as a one-process host's does. */
class FakeSocket {
  static all: FakeSocket[] = [];
  private readonly listeners: Record<string, Array<(event: unknown) => void>> = {};
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
    setTimeout(() => this.emit("open", {}), 0);
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  send(data: string): void {
    if ((JSON.parse(data) as { type: string }).type !== "subscribe") return;
    this.frame({ type: "subscribed" });
    this.frame({ type: "crossing", crosses: true });
  }
  close(): void {
    this.emit("close", { code: 1000 });
  }
  frame(frame: unknown): void {
    this.emit("message", { data: JSON.stringify(frame) });
  }
  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners[type] ?? []) listener(event);
  }
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => vi.unstubAllGlobals());

/** A host with push and one session: its history, the items it keeps after (the case keeps them), and no running turn. */
function host(history: unknown[]) {
  const counts = { state: 0, changes: 0 };
  /** Each item kept after the history read, with the time it was kept. */
  const kept: { at: number; item: unknown }[] = [];
  let at = 100;
  /** Holds the follow's first read until the case releases it. */
  let firstRead: Promise<void> | undefined;
  let answer!: (event: string, data: Record<string, unknown>) => void;
  let seq = 0;
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (init?.method === "POST" && url.includes("respond")) {
      // The send's own streamed response: the answer as it is written.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          answer = (event, data) => controller.enqueue(new TextEncoder().encode(`id: ${++seq}\nevent: ${event}\ndata: ${JSON.stringify({ type: event, sequence_number: seq, ...data })}\n\n`));
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    if (url.includes("/state")) {
      counts.state += 1;
      const query = new URL(url, "http://x").searchParams;
      const offset = Number(query.get("offset") ?? 0);
      const limit = Number(query.get("limit") ?? 200);
      const page = history.slice(offset, offset + limit);
      const nextOffset = offset + page.length;
      return json({ sessionId: "s1", flowKind: "f", at: 100, sessionCreatedAt: 1, clientData: {}, items: page, pagination: { offset, limit, total: history.length, hasMore: nextOffset < history.length, nextOffset } });
    }
    if (url.includes("/capabilities")) return json({ userStream: false, push: { transport: "websocket" } });
    // The socket's ticket, for the topics asked.
    if (url.includes("/users/u/stream")) {
      const { topics } = JSON.parse(String(init?.body)) as { topics: unknown[] };
      return json({ transport: "websocket", ticket: "t1", path: "/users/u/stream", topics });
    }
    if (url.includes("/changes")) {
      counts.changes += 1;
      if (counts.changes === 1) await firstRead;
      const since = Number(new URL(url, "http://x").searchParams.get("since") ?? 0);
      return json({ at, sessionCreatedAt: 1, items: kept.filter((entry) => entry.at >= since).map((entry) => entry.item), runs: [] });
    }
    // The session turns view: no turn running.
    if (url.includes("/views/sessionTurns")) return json({ output: [], topics: [] });
    return json({ session: { id: "s1", flowKind: "f", state: {} } });
  }) as ClientFetch;
  const client = createClient({ userId: "u", baseUrl: "http://host", fetcher });
  return {
    client,
    wrapper: ({ children }: { children: ReactNode }) => createElement(AppProvider, { client, pollIntervalMs: 100 }, children),
    counts,
    /** The session keeps `value`, and says so on its topic: the notice the socket forwards. */
    push: (value: unknown) => {
      at += 1;
      kept.push({ at, item: value });
      for (const socket of FakeSocket.all) socket.frame({ type: "notice", topic: { scope: "session", id: "s1" }, kind: "items" });
    },
    /** Holds the follow's first read until the returned release. */
    holdFirstRead: () => {
      let release!: () => void;
      firstRead = new Promise((resolve) => (release = resolve));
      return release;
    },
    sockets: () => FakeSocket.all.length,
    answer: (event: string, data: Record<string, unknown>) => answer(event, data),
  };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!check()) throw new Error("condition never held");
};

afterEach(cleanup);

/** The thread of session `s1` as the screen reads it, each value it hands back in order, and the lab's calls. */
function follow(h: ReturnType<typeof host>) {
  const views: ThreadView[] = [];
  const hook = renderHook(
    () => {
      const view = useThread("s1");
      if (view !== undefined && views.at(-1) !== view) views.push(view);
      return useApp();
    },
    { wrapper: h.wrapper },
  );
  return { views, lab: () => hook.result.current };
}

describe("a thread", () => {
  it("reads the history once and shows a new reply on the session's notice", async () => {
    const h = host([message("u1", "user", "fix the build", 10)]);
    const { views } = follow(h);

    await until(() => views.length > 0 && h.counts.changes === 1);
    expect(views.at(-1)!.running).toBe(false);
    const before = views.at(-1)!.items.length;

    h.push(message("a1", "assistant", "On it.", 20));
    await until(() => views.at(-1)!.items.length > before);
    // The reply came from a read the notice woke: the history was read once, and nothing re-read it.
    await new Promise((r) => setTimeout(r, 1_700));
    expect(h.counts.state).toBe(1);
    expect(h.counts.changes).toBe(2);
    // The client's one socket carried the notice: no connection of the thread's own.
    expect(h.sockets()).toBe(1);
  });

  it("shows the answer while it is written, from the send's streamed response", async () => {
    // The follow reads an item once it is finished; without the send's own stream the
    // thread would sit on the question until the whole answer was done.
    const h = host([message("u1", "user", "fix the build", 10)]);
    const { views, lab } = follow(h);
    await until(() => views.length > 0 && h.counts.changes === 1);

    await lab().send("s1", "and the tests");
    const writing = { id: "a2", requestId: "req_a2", type: "message", role: "assistant", ts: 30, itemIndex: 0, status: "in_progress", content: [{ type: "output_text", text: "" }] };
    h.answer("item.added", { item: writing });
    h.answer("content.delta", { itemId: "a2", contentIndex: 0, delta: "Running the te" });
    await until(() => JSON.stringify(views.at(-1)!.items).includes("Running the te"));
  });

  it("offers Load earlier on a thread longer than its first read, and reaches its first line with it", async () => {
    // 260 lines: the thread opens on the newest 200, and the person's first ask is among the rest.
    const history = Array.from({ length: 260 }, (_, i) => message(`m${i}`, i % 2 === 0 ? "user" : "assistant", `line ${i}`, 10 + i));
    const h = host(history);
    const { views } = follow(h);
    await until(() => views.length > 0 && h.counts.changes === 1);
    const opened = views.at(-1)!;
    expect(opened.items).toHaveLength(200);
    expect(opened.loadEarlier).toBeTypeOf("function");

    await opened.loadEarlier!();
    await until(() => views.at(-1)!.items.length === 260);
    const last = views.at(-1)!;
    expect(last.items[0]).toMatchObject({ role: "user", content: [{ text: "line 0" }] });
    expect(new Set(last.items.map((item) => item.id)).size).toBe(260);
    // All of it is there: nothing more to load.
    expect(last.loadEarlier).toBeUndefined();
  });

  it("says the thread's feed is live once its first read lands, for the connection bar to read", async () => {
    const h = host([message("u1", "user", "fix the build", 10)]);
    const release = h.holdFirstRead();
    const { views } = follow(h);
    await until(() => views.length > 0 && h.counts.changes === 1);
    expect(views.at(-1)!.connection).not.toBe("live");

    release();
    await until(() => views.at(-1)!.connection === "live");
  });
});
