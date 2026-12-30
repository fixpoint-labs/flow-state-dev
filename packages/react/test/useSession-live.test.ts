// @vitest-environment happy-dom
/**
 * `useSession({ live: true })`: a view that hears requests it didn't send.
 *
 * The live follow (`followSession`) is faked at the client seam, so each case
 * hands the hook exactly what the follow would and asserts on what the view
 * shows; the follow itself is `packages/client/test/session-feed.test.ts`'s.
 * The one case about a server that refuses the read runs the real follow
 * against a fetch that answers 404, because "no error, no retry" is the
 * client and hook together.
 *
 * Reads are counted where the view would look the same either way: a hook
 * that polls, or follows a session nobody asked for, renders identically.
 *
 * A request stream the hook attaches to, or reads from a send's response, is
 * captured too, so a case can drop the view's own stream partway through.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act, cleanup } from "@testing-library/react";
import type { OutputItem, SessionRun } from "@flow-state-dev/core/items";
import type { RequestStreamOptions } from "@flow-state-dev/client";
import type { FollowSessionOptions } from "@flow-state-dev/client/internal";

type CreateRequestStream = RequestStreamOptions & { url: string };
type CreateSessionStream = FollowSessionOptions;

const { sessionsMock, flowMock, requestMock, streams, requestStreams, realStream } = vi.hoisted(
  () => ({
    sessionsMock: {
      get: vi.fn(),
      state: vi.fn(),
      requests: vi.fn(),
      children: vi.fn()
    },
    flowMock: {
      send: vi.fn(),
      abort: vi.fn()
    },
    requestMock: {
      continue: vi.fn(),
      retry: vi.fn(),
      resume: vi.fn()
    },
    streams: [] as Array<{ options: CreateSessionStream; closed: boolean; vouched: boolean }>,
    requestStreams: [] as CreateRequestStream[],
    realStream: { on: false }
  })
);

vi.mock("@flow-state-dev/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/client")>();
  const { fakeClient } = await import("./support/fake-client");
  const noopSSE = () => ({
    close() {},
    get lastEventId() {
      return undefined;
    }
  });
  return {
    ...actual,
    createSSEClientFromResponse: (options: CreateRequestStream) => {
      requestStreams.push(options);
      return noopSSE();
    },
    createClient: () =>
      // A FRESH client per call, like the real factory: the hook memoizes its
      // client on its transport, so a singleton here would hide a backend change.
      fakeClient({
        sessions: { ...sessionsMock },
        flow: flowMock,
        request: requestMock,
        requestStream: (options: CreateRequestStream) => {
          requestStreams.push(options);
          return noopSSE();
        }
      })
  };
});

vi.mock("@flow-state-dev/client/internal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flow-state-dev/client/internal")>();
  const client = await vi.importActual<typeof import("@flow-state-dev/client")>("@flow-state-dev/client");
  return {
    ...actual,
    followSession: (options: CreateSessionStream) => {
      // The real follow and client, against whatever `fetch` the case stubbed.
      if (realStream.on) return actual.followSession({ ...options, client: client.createClient({ userId: "devuser", baseUrl: "" }) });
      const entry = { options, closed: false, vouched: false };
      streams.push(entry);
      return {
        close: () => {
          entry.closed = true;
        },
        reachBack: () => {}
      };
    }
  };
});

import { useSession } from "../src/hooks/useSession";

function message(requestId: string, id: string, text: string, ts: number): OutputItem {
  return {
    id,
    type: "message",
    status: "completed",
    requestId,
    itemIndex: 0,
    ts,
    provenance: { blockName: "b", blockInstanceId: "b_1", phase: "main" },
    role: "assistant",
    content: [{ type: "output_text", text }]
  } as unknown as OutputItem;
}

function snapshot(items: OutputItem[] = [], at?: number) {
  return {
    sessionId: "sess1",
    flowKind: "demo",
    at,
    clientData: {},
    items,
    pagination: { offset: 0, limit: 100, total: items.length, hasMore: false, nextOffset: items.length }
  };
}

function textOf(item: OutputItem): string {
  return ((item as unknown as { content: Array<{ text: string }> }).content[0]?.text) ?? "";
}

function texts(items: readonly OutputItem[]): string[] {
  return items.map(textOf);
}

/** What the follow hands the hook: a finished item, or a whole run set. */
type FollowEvent = { kind: "item"; item: OutputItem } | { kind: "runs"; runs: SessionRun[] };

/** The most recent open follow. */
function openFollow() {
  const open = streams.filter((s) => !s.closed);
  const follow = open[open.length - 1];
  if (follow === undefined) throw new Error("no open session follow");
  return follow;
}

/** Deliver one event on the most recent open follow. */
function deliver(event: FollowEvent): void {
  const follow = openFollow();
  act(() => {
    if (event.kind === "item") follow.options.onItem(event.item);
    else {
      follow.vouched = true;
      follow.options.onRuns?.(event.runs);
    }
  });
}

/** The follow stops for good (refused, the session gone), as the real one reports it. */
function stopFollow(): void {
  const follow = openFollow();
  follow.options.onConnection?.("stopped");
  if (follow.vouched) follow.options.onLapsed?.();
}

function item(requestId: string, value: OutputItem): FollowEvent {
  return { kind: "item", item: { ...value, requestId } };
}

function runs(ids: string[]): FollowEvent {
  return {
    kind: "runs",
    runs: ids.map((id) => ({ id, parentSessionId: "sess1", createdAt: 1, updatedAt: 1, flowId: `child.${id}` }))
  };
}

async function mountLive(options: Record<string, unknown> = {}, sessionId = "sess1") {
  const view = renderHook(
    ({ id }: { id: string }) => useSession(id, { flowKind: "demo", live: true, ...options }),
    { initialProps: { id: sessionId } }
  );
  await waitFor(() => {
    expect(streams.filter((s) => !s.closed)).toHaveLength(1);
  });
  return view;
}

describe("useSession live", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    streams.length = 0;
    requestStreams.length = 0;
    realStream.on = false;
    sessionsMock.get.mockResolvedValue({
      id: "sess1",
      flowKind: "demo",
      userId: "devuser",
      createdAt: 0,
      updatedAt: 0
    });
    sessionsMock.state.mockResolvedValue(snapshot());
    sessionsMock.requests.mockResolvedValue([]);
    sessionsMock.children.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("without `live`, opens no stream and reads nothing new (BR-18)", async () => {
    const { result } = renderHook(() => useSession("sess1", { flowKind: "demo" }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(streams).toHaveLength(0);
    // Today's mount, read for read.
    expect(sessionsMock.state).toHaveBeenCalledTimes(1);
    expect(sessionsMock.children).toHaveBeenCalledTimes(1);
    expect(sessionsMock.requests).toHaveBeenCalledTimes(1);
  });

  it("opens the stream only once the snapshot has been applied (BR-12)", async () => {
    let release: (value: unknown) => void = () => {};
    sessionsMock.state.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve))
    );
    renderHook(() => useSession("sess1", { flowKind: "demo", live: true, items: { itemTypes: ["message"] } }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(streams).toHaveLength(0);

    await act(async () => {
      release(snapshot());
    });
    await waitFor(() => expect(streams).toHaveLength(1));
    expect(streams[0].options).toMatchObject({ sessionId: "sess1", itemTypes: ["message"] });
  });

  // An omitted `since` reaches back only a minute, and a snapshot can take
  // longer than that to arrive. Starting from the snapshot's own read time
  // loses nothing kept after it.
  it("starts the stream where the snapshot's read began, by the server's clock", async () => {
    sessionsMock.state.mockResolvedValue(snapshot([], 1_700_000_000_000));
    await mountLive();
    expect(streams[0]?.options.after?.at).toBe(1_700_000_000_000);
  });

  it("opens without `since` when the snapshot names no read time", async () => {
    await mountLive();
    expect(streams[0]?.options.after?.at).toBeUndefined();
  });

  // A session id can be deleted and used again. The stream carries on from
  // the snapshot, so it follows the session the snapshot read, and no other
  // that takes its id later.
  describe("the session the snapshot read", () => {
    const of = (createdAt: number, at: number, items: OutputItem[] = []) => ({
      ...snapshot(items, at),
      sessionCreatedAt: createdAt
    });

    it("is the one the stream follows", async () => {
      sessionsMock.state.mockResolvedValue(of(7, 10));
      await mountLive();
      expect(streams[0]?.options.after).toMatchObject({ at: 10, sessionCreatedAt: 7 });
    });

    it("moves the stream to another session under the id once a snapshot of it lands", async () => {
      sessionsMock.state.mockResolvedValue(of(7, 10));
      const { result } = await mountLive();

      sessionsMock.state.mockResolvedValue(of(8, 30));
      await act(async () => {
        await result.current.refresh();
      });
      await waitFor(() => expect(streams.filter((s) => !s.closed)).toHaveLength(1));
      expect(streams).toHaveLength(2);
      expect(streams[0]?.closed).toBe(true);
      expect(streams[1]?.options.after).toMatchObject({ at: 30, sessionCreatedAt: 8 });
    });

    it("keeps the stream open when a snapshot of the same session lands", async () => {
      sessionsMock.state.mockResolvedValue(of(7, 10));
      const { result } = await mountLive();

      sessionsMock.state.mockResolvedValue(of(7, 30));
      await act(async () => {
        await result.current.refresh();
      });
      expect(streams).toHaveLength(1);
      expect(streams[0]?.closed).toBe(false);
    });

    // A later page read after another session took the id holds that
    // session's history, which can share an item with the page before it.
    it("starts a history read over when a later page comes from another session under the id", async () => {
      const lines = (from: string, count: number): OutputItem[] =>
        Array.from({ length: count }, (_, i) =>
          i === 99
            ? message("req_099", "m99", "shared", 100)
            : message(`req_${String(i).padStart(3, "0")}`, `m${i}`, `${from} ${i}`, i + 1)
        );
      const first = lines("first", 150);
      const second = lines("second", 150);
      let pages = 0;
      sessionsMock.state.mockImplementation(
        async (_id: string, options: { offset?: number; limit?: number } = {}) => {
          pages += 1;
          const history = pages === 1 ? first : second;
          const offset = options.offset ?? 0;
          const limit = options.limit ?? 100;
          return {
            ...of(pages === 1 ? 7 : 8, 10, history.slice(offset, offset + limit)),
            pagination: {
              offset,
              limit,
              total: history.length,
              hasMore: offset + limit < history.length,
              nextOffset: Math.min(offset + limit, history.length)
            }
          };
        }
      );
      const { result } = renderHook(() => useSession("sess1", { flowKind: "demo" }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(texts(result.current.items)).toEqual(second.map(textOf));
      expect(result.current.snapshot?.sessionCreatedAt).toBe(8);
    });
  });

  it("shows a line another request kept, once, however often it arrives (BR-1, BR-13)", async () => {
    sessionsMock.state.mockResolvedValue(snapshot([message("req_mine", "m0", "hello", 1)]));
    const { result } = await mountLive();

    deliver(item("req_other", message("req_other", "m1", "from another writer", 2)));
    expect(texts(result.current.items)).toEqual(["hello", "from another writer"]);

    deliver(item("req_other", message("req_other", "m1", "from another writer", 2)));
    expect(texts(result.current.items)).toEqual(["hello", "from another writer"]);
  });

  it("drops the live copy of an item its own request already delivered (BR-3)", async () => {
    sessionsMock.state.mockResolvedValue(snapshot([message("req_mine", "m0", "as streamed", 1)]));
    const { result } = await mountLive();

    deliver(item("req_mine", message("req_mine", "m0", "stale copy", 1)));
    expect(texts(result.current.items)).toEqual(["as streamed"]);
  });

  // A keyed item's id comes from its key, so two requests that keep the same
  // key keep the same id. Each is its own item: neither is a repeat of the
  // other, and neither replaces the other.
  it("shows both of two requests' items that share an id, as a reload shows them (BR-22)", async () => {
    const fromA = message("req_a", "keyed", "from a", 1);
    const fromB = message("req_b", "keyed", "from b", 2);
    sessionsMock.state.mockResolvedValue(snapshot([fromA]));
    const { result } = await mountLive();

    deliver(item("req_b", fromB));
    expect(texts(result.current.items)).toEqual(["from a", "from b"]);

    sessionsMock.state.mockResolvedValue(snapshot([fromA, fromB]));
    const reload = renderHook(() => useSession("sess1", { flowKind: "demo" }));
    await waitFor(() => expect(reload.result.current.isLoading).toBe(false));
    expect(texts(reload.result.current.items)).toEqual(["from a", "from b"]);
  });

  it("orders live items as a reload would, not by arrival (BR-5)", async () => {
    const { result } = await mountLive();

    deliver(item("req_2", message("req_2", "later", "second", 20)));
    deliver(item("req_1", message("req_1", "earlier", "first", 10)));
    expect(texts(result.current.items)).toEqual(["first", "second"]);
  });

  // Two requests' items can share a time and a request-local index. Live, they
  // arrive in any order; a reload lists them in whatever order the server's
  // store gave. Both have to come out the same.
  it("orders two requests' items that tie on time and index the same way live and on reload", async () => {
    const fromA = message("req_a", "a1", "from a", 5);
    const fromB = message("req_b", "b1", "from b", 5);
    const { result } = await mountLive();

    deliver(item("req_b", fromB));
    deliver(item("req_a", fromA));
    expect(texts(result.current.items)).toEqual(["from a", "from b"]);

    sessionsMock.state.mockResolvedValue(snapshot([fromB, fromA]));
    const reload = renderHook(() => useSession("sess1", { flowKind: "demo" }));
    await waitFor(() => expect(reload.result.current.isLoading).toBe(false));
    expect(texts(reload.result.current.items)).toEqual(["from a", "from b"]);
  });

  it("applies the view's own item filter to live items", async () => {
    const { result } = await mountLive({ items: { itemTypes: ["message"] } });

    deliver(
      item("req_1", { ...message("req_1", "s1", "", 1), type: "status", message: "busy" } as unknown as OutputItem)
    );
    deliver(item("req_1", { ...message("req_1", "t1", "passing", 2), transient: true } as OutputItem));
    expect(result.current.items).toEqual([]);
  });

  it("leaves the latest request and the streaming flag alone (BR-19)", async () => {
    const { result } = await mountLive();
    const requestReads = sessionsMock.requests.mock.calls.length;

    deliver(item("req_other", message("req_other", "m1", "from another writer", 2)));
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.latestRequest).toBeNull();
    expect(sessionsMock.requests).toHaveBeenCalledTimes(requestReads);
  });

  it("keeps a live item a slower snapshot read lacks", async () => {
    const { result } = await mountLive();

    let release: (value: unknown) => void = () => {};
    sessionsMock.state.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve))
    );
    let refreshing: Promise<void> = Promise.resolve();
    act(() => {
      refreshing = result.current.refresh();
    });
    deliver(item("req_other", message("req_other", "m1", "arrived mid-read", 2)));

    await act(async () => {
      // Read before the line was kept, so it doesn't hold it.
      release(snapshot());
      await refreshing;
    });
    expect(texts(result.current.items)).toEqual(["arrived mid-read"]);
  });

  // Whether a snapshot may drop a live item is a question of order, whether
  // its read began before the item arrived, and never of how long it took.
  it("keeps a live item a snapshot lacks whose read began first, however late the read lands", async () => {
    const { result } = await mountLive();

    let release: (value: unknown) => void = () => {};
    sessionsMock.state.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve))
    );
    let refreshing: Promise<void> = Promise.resolve();
    act(() => {
      refreshing = result.current.refresh();
    });
    deliver(item("req_other", message("req_other", "m1", "arrived mid-read", 2)));

    // The tab sleeps for two minutes before the read lands.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    try {
      await act(async () => {
        release(snapshot());
        await refreshing;
      });
    } finally {
      clock.mockRestore();
    }
    expect(texts(result.current.items)).toEqual(["arrived mid-read"]);
  });

  // The session stream sends only what the server has kept, so a read that
  // began after a line arrived holds it, or shows it is gone.
  it("drops a live item a snapshot lacks whose read began after it arrived", async () => {
    const { result } = await mountLive();
    deliver(item("req_other", message("req_other", "m1", "since removed", 2)));
    expect(texts(result.current.items)).toEqual(["since removed"]);

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.items).toEqual([]);
  });

  // Snapshot reads overlap: the mount read, a request's closing read,
  // `refresh()`. The one requested last is the newest, whichever lands last.
  describe("two snapshot reads in flight at once", () => {
    /** Hold every snapshot read until the case releases it, in request order. */
    function holdReads() {
      const reads: Array<{ resolve: (value: unknown) => void; reject: (cause: unknown) => void }> = [];
      sessionsMock.state.mockImplementation(
        () => new Promise((resolve, reject) => reads.push({ resolve, reject }))
      );
      return reads;
    }

    it("never lets the older read undo the newer one", async () => {
      const { result } = await mountLive();
      sessionsMock.get
        .mockResolvedValueOnce({ id: "sess1", flowKind: "demo", userId: "devuser", createdAt: 0, updatedAt: 0, title: "older" })
        .mockResolvedValueOnce({ id: "sess1", flowKind: "demo", userId: "devuser", createdAt: 0, updatedAt: 0, title: "newer" });
      const reads = holdReads();

      let older: Promise<void> = Promise.resolve();
      let newer: Promise<void> = Promise.resolve();
      act(() => {
        older = result.current.refresh();
      });
      deliver(item("req_other", message("req_other", "m1", "kept", 2)));
      act(() => {
        newer = result.current.refresh();
      });

      // The newer read holds the line and settles it.
      await act(async () => {
        reads[1]!.resolve({ ...snapshot([message("req_other", "m1", "kept", 2)], 20), clientData: { session: { step: 2 } } });
        await newer;
      });
      // The older read began before the line arrived, and lands last.
      await act(async () => {
        reads[0]!.resolve({ ...snapshot([], 10), clientData: { session: { step: 1 } } });
        await older;
      });

      expect(texts(result.current.items)).toEqual(["kept"]);
      expect(result.current.snapshot?.clientData).toEqual({ session: { step: 2 } });
      expect(result.current.detail?.title).toBe("newer");
    });

    it("shows no error when the older read fails after the newer one landed", async () => {
      const { result } = await mountLive();
      const reads = holdReads();

      let older: Promise<void> = Promise.resolve();
      let newer: Promise<void> = Promise.resolve();
      act(() => {
        older = result.current.refresh();
        newer = result.current.refresh();
      });
      await act(async () => {
        reads[1]!.resolve(snapshot([], 20));
        await newer;
      });
      await act(async () => {
        reads[0]!.reject(new Error("connection reset"));
        await older;
      });

      expect(result.current.error).toBeNull();
    });

    it("never lets a read of the previous session land on the next one", async () => {
      const view = await mountLive();
      const reads = holdReads();
      let refreshing: Promise<void> = Promise.resolve();
      act(() => {
        refreshing = view.result.current.refresh();
      });

      view.rerender({ id: "sess2" });
      await waitFor(() => expect(reads).toHaveLength(2));

      // The previous session's read lands first, while the next one's is still out.
      await act(async () => {
        reads[0]!.resolve(snapshot([message("req_1", "m1", "first session", 2)]));
        await refreshing;
      });
      expect(texts(view.result.current.items)).toEqual([]);

      await act(async () => {
        reads[1]!.resolve({ ...snapshot([message("req_2", "m2", "second session", 3)]), sessionId: "sess2" });
      });
      await waitFor(() => expect(texts(view.result.current.items)).toEqual(["second session"]));
    });
  });

  // The snapshot is read a page at a time, by offset. Retention removing a
  // request, or a keyed item emitted again, moves what the later pages hold.
  describe("a snapshot longer than a page", () => {
    const history = (count: number): OutputItem[] =>
      Array.from({ length: count }, (_, i) =>
        message(`req_${String(i).padStart(3, "0")}`, `m${i}`, `line ${i}`, i + 1)
      );

    /** Serve the session's history by offset, as the route does; `onRead` runs after each page is cut. */
    function serve(current: () => OutputItem[], onRead: () => void = () => {}) {
      sessionsMock.state.mockImplementation(
        async (_id: string, options: { offset?: number; limit?: number } = {}) => {
          const all = current();
          const offset = options.offset ?? 0;
          const limit = options.limit ?? 100;
          const page = all.slice(offset, offset + limit);
          onRead();
          return {
            ...snapshot(page, 10),
            pagination: {
              offset,
              limit,
              total: all.length,
              hasMore: offset + limit < all.length,
              nextOffset: Math.min(offset + limit, all.length)
            }
          };
        }
      );
    }

    async function mount() {
      const view = renderHook(() => useSession("sess1", { flowKind: "demo" }));
      await waitFor(() => expect(view.result.current.isLoading).toBe(false));
      return view;
    }

    it("reads a history that holds still whole, every item once", async () => {
      const kept = history(250);
      serve(() => kept);
      const { result } = await mount();
      expect(texts(result.current.items)).toEqual(kept.map(textOf));
    });

    it("starts over when a request on a page already read is removed, so no item is skipped", async () => {
      let kept = history(150);
      let pages = 0;
      serve(
        () => kept,
        () => {
          pages += 1;
          // Retention removes the oldest request just after the first page is read.
          if (pages === 1) kept = kept.slice(1);
        }
      );
      const { result } = await mount();
      expect(result.current.error).toBeNull();
      expect(texts(result.current.items)).toEqual(kept.map(textOf));
      expect(texts(result.current.items)).toContain("line 100");
    });

    it("gives up with an error, rather than show part of the history as all of it, when it never holds still", async () => {
      let kept = history(150);
      serve(
        () => kept,
        () => {
          kept = kept.slice(1);
        }
      );
      const { result } = await mount();
      expect(result.current.error).not.toBeNull();
      expect(result.current.items).toEqual([]);
      expect(sessionsMock.state).toHaveBeenCalledTimes(10);
    });

    it("takes the give-up error away once a later read holds still", async () => {
      let kept = history(150);
      let moving = true;
      serve(
        () => kept,
        () => {
          if (moving) kept = kept.slice(1);
        }
      );
      const { result } = await mount();
      expect(result.current.error?.message).toMatch(/changed during each of 5 reads/);

      moving = false;
      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.error).toBeNull();
      expect(texts(result.current.items)).toEqual(kept.map(textOf));
    });
  });

  // A snapshot read that fails shows its error until a read requested after it
  // lands. Nothing else a snapshot read does touches the error.
  describe("an error a snapshot read left", () => {
    it("goes once a later read lands", async () => {
      const { result } = await mountLive();
      sessionsMock.state.mockRejectedValueOnce(new Error("connection reset"));
      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.error?.message).toBe("connection reset");

      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.error).toBeNull();
    });

    it("stays when a read requested before the failed one lands after it", async () => {
      const { result } = await mountLive();
      const reads: Array<{ resolve: (value: unknown) => void; reject: (cause: unknown) => void }> = [];
      sessionsMock.state.mockImplementation(
        () => new Promise((resolve, reject) => reads.push({ resolve, reject }))
      );

      let older: Promise<void> = Promise.resolve();
      let newer: Promise<void> = Promise.resolve();
      act(() => {
        older = result.current.refresh();
        newer = result.current.refresh();
      });
      await act(async () => {
        reads[1]!.reject(new Error("connection reset"));
        await newer;
      });
      await act(async () => {
        reads[0]!.resolve(snapshot([], 10));
        await older;
      });

      expect(result.current.error?.message).toBe("connection reset");
    });

    it("leaves an action's error alone, though a read failed before it", async () => {
      const { result } = await mountLive();
      sessionsMock.state.mockRejectedValueOnce(new Error("connection reset"));
      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.error?.message).toBe("connection reset");

      flowMock.send.mockRejectedValue(new Error("rate limited"));
      await act(async () => {
        await result.current.sendAction("say", { text: "hi" }).catch(() => {});
      });
      expect(result.current.error?.message).toBe("rate limited");

      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.error?.message).toBe("rate limited");
    });

    it("leaves the error the mount's lookup of running requests left", async () => {
      sessionsMock.get.mockResolvedValue({
        id: "sess1",
        flowKind: "demo",
        userId: "devuser",
        createdAt: 0,
        updatedAt: 0,
        latestRequestId: "req_mine"
      });
      sessionsMock.requests.mockImplementation(
        async (_id: string, options: { status?: string } = {}) => {
          if (options.status === "in_progress") throw new Error("lookup failed");
          return [];
        }
      );
      const { result } = renderHook(() => useSession("sess1", { flowKind: "demo", autoResume: true }));
      await waitFor(() => expect(result.current.error?.message).toBe("lookup failed"));

      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.error?.message).toBe("lookup failed");
    });
  });

  // The view shows the user's message the moment it is sent, until the
  // server's copy replaces it. That copy can come from either stream.
  describe("the message the view shows while it sends", () => {
    function userMessage(requestId: string, id: string, text: string): OutputItem {
      return { ...message(requestId, id, text, 3), role: "user" } as OutputItem;
    }

    /** Send `text` as the user's message; the request's id, and the stream its response opened. */
    async function send(result: { current: ReturnType<typeof useSession> }, text: string) {
      flowMock.send.mockResolvedValue(
        new Response("", { headers: { "content-type": "text/event-stream" } })
      );
      await act(async () => {
        await result.current.sendAction("say", { text }, { userMessage: text });
      });
      const options = flowMock.send.mock.calls.at(-1)?.[2] as { requestId: string };
      return { requestId: options.requestId, own: requestStreams.at(-1)! };
    }

    it("gives way to the server's copy from its own stream", async () => {
      const { result } = await mountLive();
      const { requestId, own } = await send(result, "hi there");

      act(() => {
        own.onItemAdded?.({
          stream: "request",
          requestId,
          sequence_number: 1,
          ts: 3,
          type: "item.added",
          item: userMessage(requestId, "u1", "hi there")
        } as never);
      });
      expect(texts(result.current.items)).toEqual(["hi there"]);
      expect(result.current.items[0]?.id).toBe("u1");
    });

    it("gives way to the server's copy from the session stream when its own stream dropped first", async () => {
      const { result } = await mountLive();
      const { requestId, own } = await send(result, "hi there");
      expect(texts(result.current.items)).toEqual(["hi there"]);

      act(() => {
        own.onError?.(new Error("connection dropped"));
      });
      deliver(item(requestId, userMessage(requestId, "u1", "hi there")));
      expect(texts(result.current.items)).toEqual(["hi there"]);
      expect(result.current.items[0]?.id).toBe("u1");
    });

    // The files go with the send, beside the input, and the line the view
    // shows at once holds them too, so they don't pop in when the server's
    // copy arrives.
    it("sends the files beside the input and shows them on the line at once", async () => {
      const { result } = await mountLive();
      const shot = { type: "file" as const, mediaType: "image/png", data: "fsd-blob:b_0123456789abcdef", filename: "shot.png" };
      flowMock.send.mockResolvedValue(new Response("", { headers: { "content-type": "text/event-stream" } }));
      await act(async () => {
        await result.current.sendAction("say", { text: "look" }, { userMessage: "look", attachments: [shot] });
      });

      const [, input, options] = flowMock.send.mock.calls.at(-1)!;
      expect(input).toEqual({ text: "look" });
      expect(options).toMatchObject({ attachments: [shot] });
      expect((result.current.items[0] as { content: unknown[] }).content).toEqual([{ type: "output_text", text: "look" }, shot]);
    });

    it("stays when another request's message arrives", async () => {
      const { result } = await mountLive();
      await send(result, "mine");

      deliver(item("req_other", userMessage("req_other", "u9", "theirs")));
      expect(texts(result.current.items)).toEqual(["theirs", "mine"]);
    });
  });

  // The session stream sends only finished items, so a held copy that is
  // still unfinished can only be a partial one.
  describe("a finished copy over a partial one (BR-3)", () => {
    const partial = (text: string): OutputItem =>
      ({ ...message("req_mine", "m1", text, 2), status: "in_progress" }) as OutputItem;

    /** Mount live, attached to the view's own running request `req_mine`. */
    async function mountAttached() {
      sessionsMock.get.mockResolvedValue({
        id: "sess1",
        flowKind: "demo",
        userId: "devuser",
        createdAt: 0,
        updatedAt: 0,
        latestRequestId: "req_mine"
      });
      sessionsMock.requests.mockResolvedValue([
        { id: "req_mine", sessionId: "sess1", status: "in_progress", createdAt: 1, updatedAt: 1 }
      ]);
      const view = await mountLive({ autoResume: true });
      await waitFor(() => expect(requestStreams).toHaveLength(1));
      return { ...view, own: requestStreams[0]! };
    }

    function requestEvent(type: string, fields: Record<string, unknown>) {
      return { stream: "request", requestId: "req_mine", sequence_number: 1, ts: 2, type, ...fields } as never;
    }

    it("shows the finished item when the view's own stream dropped partway through it", async () => {
      const { result, own } = await mountAttached();
      act(() => {
        own.onItemAdded?.(requestEvent("item.added", { item: partial("Hel") }));
        own.onError?.(new Error("connection dropped"));
      });
      expect(texts(result.current.items)).toEqual(["Hel"]);

      deliver(item("req_mine", message("req_mine", "m1", "Hello there", 2)));
      expect(texts(result.current.items)).toEqual(["Hello there"]);
      expect(result.current.items[0]?.status).toBe("completed");
    });

    it("drops text still queued for the partial copy, which the finished one already holds", async () => {
      const { result, own } = await mountAttached();
      act(() => {
        own.onItemAdded?.(requestEvent("item.added", { item: partial("") }));
      });
      act(() => {
        // Queued for the next flush, and the finished copy lands first.
        own.onContentDelta?.(requestEvent("content.delta", { itemId: "m1", contentIndex: 0, delta: "Hel" }));
        streams[streams.length - 1]!.options.onItem(message("req_mine", "m1", "Hello there", 2));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(texts(result.current.items)).toEqual(["Hello there"]);
    });

    it("keeps the finished item when its own stream catches up after it, then drops", async () => {
      const { result, own } = await mountAttached();
      deliver(item("req_mine", message("req_mine", "m1", "Hello there", 2)));

      // The own stream lags: it now sends the item's start, then drops.
      act(() => {
        own.onItemAdded?.(requestEvent("item.added", { item: partial("") }));
        own.onContentAdded?.(
          requestEvent("content.added", { itemId: "m1", contentIndex: 0, content: { type: "output_text", text: "" } })
        );
        own.onContentDelta?.(requestEvent("content.delta", { itemId: "m1", contentIndex: 0, delta: "Hel" }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      act(() => {
        own.onError?.(new Error("connection dropped"));
      });

      expect(texts(result.current.items)).toEqual(["Hello there"]);
      expect(result.current.items[0]?.status).toBe("completed");
    });

    // A finished message can still gain a part, such as synthesized audio,
    // after its text is done. That is not an older copy, so it lands.
    it("still takes a part added to an item after it finished", async () => {
      const { result, own } = await mountAttached();
      const audio = { type: "output_audio", audio: "AAAA", mediaType: "audio/mpeg" };
      const partTypes = () =>
        (result.current.items[0] as unknown as { content: Array<{ type: string }> }).content.map((part) => part.type);
      act(() => {
        own.onItemAdded?.(requestEvent("item.added", { item: partial("") }));
        own.onItemDone?.(requestEvent("item.done", { item: message("req_mine", "m1", "Hello there", 2) }));
        // Streamed audio opens its part here and closes it once playback is sent.
        own.onContentAdded?.(requestEvent("content.added", { itemId: "m1", contentIndex: 1, content: audio }));
      });
      expect(partTypes()).toEqual(["output_text", "output_audio"]);

      act(() => {
        own.onContentDone?.(requestEvent("content.done", { itemId: "m1", contentIndex: 1, content: audio }));
      });
      expect(partTypes()).toEqual(["output_text", "output_audio"]);
      expect(texts(result.current.items)).toEqual(["Hello there"]);
    });

    // The session stream sends each copy once, so a part another request's
    // item gains after it finished reaches the view in a later snapshot: the
    // same copy, read later, settles the one the view holds.
    it("takes a later snapshot's copy of a finished item that has gained a part since", async () => {
      const { result } = await mountLive();
      deliver(item("req_other", message("req_other", "m1", "Hello there", 2)));

      const voiced = message("req_other", "m1", "Hello there", 2) as unknown as { content: unknown[] };
      voiced.content.push({ type: "output_audio", audio: "AAAA", mediaType: "audio/mpeg" });
      sessionsMock.state.mockResolvedValueOnce(snapshot([voiced as unknown as OutputItem]));
      await act(async () => {
        await result.current.refresh();
      });
      const parts = (result.current.items[0] as unknown as { content: Array<{ type: string }> }).content;
      expect(parts.map((part) => part.type)).toEqual(["output_text", "output_audio"]);
    });

    it("keeps a live finished item over a slower snapshot read that holds it partial", async () => {
      const { result } = await mountLive();

      let release: (value: unknown) => void = () => {};
      sessionsMock.state.mockImplementationOnce(
        () => new Promise((resolve) => (release = resolve))
      );
      let refreshing: Promise<void> = Promise.resolve();
      act(() => {
        refreshing = result.current.refresh();
      });
      deliver(item("req_mine", message("req_mine", "m1", "Hello there", 2)));

      await act(async () => {
        // Read while the line was still being written.
        release(snapshot([partial("Hel")]));
        await refreshing;
      });
      expect(texts(result.current.items)).toEqual(["Hello there"]);
    });

    it("keeps an item its own stream delivered after a slower snapshot read began", async () => {
      const { result, own } = await mountAttached();

      let release: (value: unknown) => void = () => {};
      sessionsMock.state.mockImplementationOnce(
        () => new Promise((resolve) => (release = resolve))
      );
      let refreshing: Promise<void> = Promise.resolve();
      act(() => {
        refreshing = result.current.refresh();
      });
      act(() => {
        own.onItemAdded?.(requestEvent("item.added", { item: partial("") }));
        own.onItemDone?.(requestEvent("item.done", { item: message("req_mine", "m1", "Hello there", 2) }));
      });

      await act(async () => {
        // Read before the item was kept.
        release(snapshot());
        await refreshing;
      });
      expect(texts(result.current.items)).toEqual(["Hello there"]);
    });

    // A keyed item is sent again, finished, each time it is emitted: one id,
    // a later time and index, the whole data replaced. Two such copies can
    // arrive in either order, from either stream or a snapshot, and the view
    // keeps the one emitted last.
    describe("two finished copies of one keyed item", () => {
      function plan(step: number, ts: number, itemIndex: number): OutputItem {
        return {
          id: "item_data_keyed:plan",
          type: "data",
          status: "completed",
          requestId: "req_mine",
          itemIndex,
          ts,
          provenance: { blockName: "b", blockInstanceId: "b_1", phase: "main" },
          dataType: "plan-view",
          value: { step },
          key: "plan"
        } as unknown as OutputItem;
      }
      const steps = (items: readonly OutputItem[]) =>
        items.map((shown) => (shown as unknown as { value: { step: number } }).value.step);

      it("keeps the later copy when the session stream brings it before the view's own stream brings the earlier", async () => {
        const { result, own } = await mountAttached();
        deliver(item("req_mine", plan(2, 5, 3)));

        act(() => {
          own.onItemAdded?.(requestEvent("item.added", { item: plan(1, 4, 1) }));
          own.onItemDone?.(requestEvent("item.done", { item: plan(1, 4, 1) }));
        });
        expect(steps(result.current.items)).toEqual([2]);
      });

      it("takes the later copy from the session stream over the earlier one its own stream brought", async () => {
        const { result, own } = await mountAttached();
        act(() => {
          own.onItemAdded?.(requestEvent("item.added", { item: plan(1, 4, 1) }));
          own.onItemDone?.(requestEvent("item.done", { item: plan(1, 4, 1) }));
          own.onError?.(new Error("connection dropped"));
        });
        expect(steps(result.current.items)).toEqual([1]);

        deliver(item("req_mine", plan(2, 5, 3)));
        expect(steps(result.current.items)).toEqual([2]);
      });

      it("keeps the later copy over a snapshot that holds the earlier one", async () => {
        const { result, own } = await mountAttached();
        act(() => {
          own.onItemDone?.(requestEvent("item.done", { item: plan(2, 5, 3) }));
        });

        // Read after the later copy arrived, but before it was kept.
        sessionsMock.state.mockResolvedValueOnce(snapshot([plan(1, 4, 1)]));
        await act(async () => {
          await result.current.refresh();
        });
        expect(steps(result.current.items)).toEqual([2]);
      });

      // Copies emitted in one millisecond share a time; the index still orders them.
      it("orders two copies that share a time by their index", async () => {
        const { result, own } = await mountAttached();
        deliver(item("req_mine", plan(2, 5, 3)));
        act(() => {
          own.onItemDone?.(requestEvent("item.done", { item: plan(1, 5, 1) }));
        });
        expect(steps(result.current.items)).toEqual([2]);
      });
    });
  });

  it("re-reads the runs on a nudge and keeps a run the page lacks (BR-7, BR-23)", async () => {
    sessionsMock.children.mockResolvedValue([
      { id: "run_new", parentSessionId: "sess1", createdAt: 5, updatedAt: 5, flowId: "child.run_new", status: "active" }
    ]);
    const { result } = await mountLive();
    await waitFor(() => expect(result.current.childSessions).toHaveLength(1));
    const reads = sessionsMock.children.mock.calls.length;

    deliver(runs(["run_new", "run_old"]));
    await waitFor(() =>
      expect(sessionsMock.children).toHaveBeenCalledTimes(reads + 1)
    );
    await waitFor(() =>
      expect(result.current.childSessions.map((row) => [row.id, row.status, row.flowId])).toEqual([
        ["run_new", "active", "child.run_new"],
        ["run_old", "active", "child.run_old"]
      ])
    );

    // Both finish: the page re-read shows them finished and nothing is kept.
    sessionsMock.children.mockResolvedValue([
      { id: "run_new", parentSessionId: "sess1", createdAt: 5, updatedAt: 6, status: "completed" }
    ]);
    deliver(runs([]));
    await waitFor(() =>
      expect(result.current.childSessions.map((row) => [row.id, row.status])).toEqual([
        ["run_new", "completed"]
      ])
    );
  });

  // While the stream follows the session, "active" reads as working. Once it
  // stops following, the rows are the last the view heard: kept, as a failed
  // re-read keeps them, and marked stale so none reads as working.
  describe("when the stream stops following the session", () => {
    const page = () => [
      { id: "run_new", parentSessionId: "sess1", createdAt: 5, updatedAt: 5, flowId: "child.run_new", status: "active" }
    ];

    async function mountFollowing() {
      sessionsMock.children.mockResolvedValue(page());
      const view = await mountLive();
      deliver(runs(["run_new", "run_old"]));
      await waitFor(() => expect(view.result.current.childSessions).toHaveLength(2));
      expect(view.result.current.childSessionsStale).toBe(false);
      return view;
    }

    it("marks the rows stale for good once the follow is refused after following", async () => {
      const { result } = await mountFollowing();

      // The session is deleted: the next read is refused.
      act(() => stopFollow());
      expect(result.current.childSessionsStale).toBe(true);
      expect(result.current.childSessions.map((row) => row.id)).toEqual(["run_new", "run_old"]);

      // A later read of the page succeeds, but nothing follows the session now.
      await act(async () => {
        await result.current.refresh();
      });
      expect(result.current.childSessionsStale).toBe(true);
    });

    it("marks the rows stale while reads are failing, and current again once a read names the runs", async () => {
      const { result } = await mountFollowing();

      // The socket drops; the timer reads still land.
      act(() => openFollow().options.onConnection?.("reconnecting"));
      expect(result.current.childSessionsStale).toBe(false);

      // A read failed.
      act(() => {
        openFollow().options.onConnection?.("lapsed");
        openFollow().options.onLapsed?.();
      });
      expect(result.current.childSessionsStale).toBe(true);
      expect(result.current.childSessions.map((row) => row.id)).toEqual(["run_new", "run_old"]);

      // Back: a read names the runs.
      deliver(runs(["run_new"]));
      await waitFor(() => expect(result.current.childSessionsStale).toBe(false));
      expect(result.current.childSessions.map((row) => row.id)).toEqual(["run_new"]);
    });

    it("leaves the view as it would be without live when refused before it named anything (BR-16)", async () => {
      sessionsMock.children.mockResolvedValue(page());
      const { result } = await mountLive();
      await waitFor(() => expect(result.current.childSessions).toHaveLength(1));

      act(() => stopFollow());
      expect(result.current.childSessionsStale).toBe(false);
    });

    it("starts the next session's view current", async () => {
      const view = await mountFollowing();
      act(() => stopFollow());
      expect(view.result.current.childSessionsStale).toBe(true);

      sessionsMock.state.mockResolvedValue({ ...snapshot(), sessionId: "sess2" });
      view.rerender({ id: "sess2" });
      await waitFor(() => expect(streams.filter((s) => !s.closed)).toHaveLength(1));
      await waitFor(() => expect(streams.at(-1)!.options.sessionId).toBe("sess2"));
      expect(view.result.current.childSessionsStale).toBe(false);
    });
  });

  it("closes on unmount, and on a session switch opens for the new session after its snapshot", async () => {
    const view = await mountLive();
    const first = streams[0];

    sessionsMock.state.mockResolvedValue({ ...snapshot(), sessionId: "sess2" });
    view.rerender({ id: "sess2" });
    await waitFor(() => expect(streams).toHaveLength(2));
    expect(first.closed).toBe(true);
    expect(streams[1].options.sessionId).toBe("sess2");

    view.unmount();
    expect(streams[1].closed).toBe(true);
  });

  // The follow names the runs only when they change, so the rows must read current again once a read
  // lands after a failed one, even on a quiet session whose runs are the same as before.
  it("reads current again once a read lands after a failed one, though the runs did not change", async () => {
    realStream.on = true;
    const changes: number[] = [];
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (!url.includes("/api/flows/sessions/sess1/changes")) return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      changes.push(changes.length + 1);
      if (changes.length === 2) return new Response(JSON.stringify({ error: "store offline" }), { status: 503, headers: { "content-type": "application/json" } });
      const body = { at: 1_000 + changes.length, sessionCreatedAt: 1, items: [], runs: [{ id: "run_1", parentSessionId: "sess1", createdAt: 1, updatedAt: 1, flowId: "child.run_1" }] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useSession("sess1", { flowKind: "demo", live: true }));
    await waitFor(() => expect(changes.length).toBeGreaterThanOrEqual(1), { timeout: 5_000 });
    await waitFor(() => expect(result.current.childSessionsStale).toBe(true), { timeout: 8_000 });
    await waitFor(() => expect(changes.length).toBeGreaterThanOrEqual(3), { timeout: 8_000 });
    await waitFor(() => expect(result.current.childSessionsStale).toBe(false), { timeout: 3_000 });
  }, 30_000);

  it("treats a server that refuses the read as no follow: no error, no retry (BR-16)", async () => {
    realStream.on = true;
    const fetchMock = vi.fn(async (_input: unknown) => new Response("{}", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const reads = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/flows/sessions/sess1/changes"));

    const { result } = renderHook(() => useSession("sess1", { flowKind: "demo", live: true }));
    await waitFor(() => expect(reads()).toHaveLength(1), { timeout: 3_000 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2_500));
    });

    expect(reads()).toHaveLength(1);
    expect(result.current.error).toBeNull();
    expect(result.current.childSessionsStale).toBe(false);
  });
});
