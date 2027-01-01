/**
 * `GET /sessions/:sessionId/changes` as a route: where it sits in the table,
 * and that it answers exactly what the session snapshot shows. The
 * store-dependent behaviour (what is read, and how runs are paged) is the
 * conformance suite's, run per adapter.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { buildBlockInstanceId } from "@flow-state-dev/core/internal";
import type { OutputItem, SessionChanges } from "@flow-state-dev/core/items";
import {
  createFlowApiRouter,
  createFlowRegistry,
  disposeFlowApiRouter
} from "../src";
import {
  createInMemoryStores
} from "../src/host";
import { parseFlowRoute, withChangeBus } from "../src/host";
import type { RequestRecord, SessionRecord } from "../src/host";
import type { StoreRegistry } from "../src";
import { SESSION_CHANGES_LIMITS } from "../src/routes/session-changes-routes";

type Router = ReturnType<typeof createFlowApiRouter>;

describe("route registration", () => {
  it("resolves GET /sessions/:sessionId/changes", () => {
    expect(parseFlowRoute("GET", ["sessions", "sess_abc", "changes"])).toEqual({
      kind: "session_changes",
      sessionId: "sess_abc"
    });
  });

  it("does not shadow the sibling session reads", () => {
    expect(parseFlowRoute("GET", ["sessions", "sess_abc", "state"]).kind).toBe(
      "get_session_state"
    );
    expect(parseFlowRoute("GET", ["sessions", "sess_abc", "children"]).kind).toBe(
      "list_session_children"
    );
    expect(parseFlowRoute("GET", ["sessions", "sess_abc", "requests"]).kind).toBe(
      "list_session_requests"
    );
  });
});

// ---------------------------------------------------------------------------
// V2: the changes read and the snapshot show one set
// ---------------------------------------------------------------------------

const REQ_A = "req_a";
const REQ_B = "req_b";
const GATE = buildBlockInstanceId(REQ_A, "root/step[0]", 0);
const OTHER = buildBlockInstanceId(REQ_A, "root/step[1]", 0);
const IN_B = buildBlockInstanceId(REQ_B, "root", 0);

/** One item of `type`, finished, owned by `instanceId`. */
function item(
  requestId: string,
  id: string,
  type: string,
  itemIndex: number,
  instanceId: string,
  extra: Record<string, unknown> = {}
): OutputItem {
  return {
    id,
    type,
    status: "completed",
    requestId,
    itemIndex,
    ts: itemIndex,
    provenance: { blockName: "b", blockInstanceId: instanceId, phase: "main" },
    ...extra
  } as unknown as OutputItem;
}

const text = (value: string) => ({ role: "assistant", content: [{ type: "output_text", text: value }] });

/**
 * Every item kind the item registry names, in two requests, with the three
 * ways a snapshot hides one: a kind that is never shown (traces, router
 * decisions, state snapshots), a stamp that hides it from the client, and a
 * copy a crash-recovery re-run superseded.
 */
const REQUEST_A_ITEMS: OutputItem[] = [
  item(REQ_A, "t1", "block_trace", 0, GATE, { status: "in_progress" }),
  item(REQ_A, "m_superseded", "message", 1, GATE, text("run one")),
  item(REQ_A, "t2", "block_trace", 2, GATE),
  item(REQ_A, "m_rerun", "message", 3, GATE, text("run two")),
  item(REQ_A, "m_hidden", "message", 4, OTHER, {
    ...text("not for the client"),
    itemVisibility: { client: false, history: true }
  }),
  item(REQ_A, "reasoning", "reasoning", 5, OTHER, { summary: [] }),
  item(REQ_A, "tool", "tool_output", 6, OTHER, { callId: "c1", toolName: "t", output: {} }),
  item(REQ_A, "data", "data", 7, OTHER, { dataType: "widget", value: {} }),
  item(REQ_A, "container", "container", 8, OTHER, { children: [] }),
  item(REQ_A, "status", "status", 9, OTHER, { message: "working" }),
  item(REQ_A, "state_change", "state_change", 10, OTHER, { scope: "session", changes: [] }),
  item(REQ_A, "resource_change", "resource_change", 11, OTHER, { resourcePath: "r" }),
  item(REQ_A, "error", "error", 12, OTHER, { message: "boom", code: "x" }),
  item(REQ_A, "source", "source", 13, OTHER, { url: "https://example.test" }),
  item(REQ_A, "router_decision", "router_decision", 14, OTHER, { route: "a" }),
  item(REQ_A, "state_snapshot", "state_snapshot", 15, OTHER, { state: {} }),
  item(REQ_A, "generator_step", "generator_step", 16, OTHER, { stepNumber: 0 })
];

const REQUEST_B_ITEMS: OutputItem[] = [
  item(REQ_B, "t_b", "block_trace", 0, IN_B),
  item(REQ_B, "suspension", "suspension", 1, IN_B, { blockInstanceId: IN_B }),
  item(REQ_B, "suspension_resume", "suspension_resume", 2, IN_B),
  item(REQ_B, "continuation", "continuation", 3, IN_B),
  item(REQ_B, "m_b", "message", 4, IN_B, text("from b"))
];

/** Seed `s1` with both requests, finished and last updated at `now`. */
async function seedSession(stores: StoreRegistry, now = Date.now()): Promise<void> {
  const record: SessionRecord = {
    orgId: DEFAULT_ORG_ID,
    id: "s1",
    flowKind: "chat",
    userId: "alice",
    state: {},
    version: 0,
    createdAt: now,
    updatedAt: now,
    journal: []
  };
  await stores.session.set(record.id, record, "any");
  for (const [id, items] of [
    [REQ_A, REQUEST_A_ITEMS],
    [REQ_B, REQUEST_B_ITEMS]
  ] as const) {
    const request = {
      id,
      sessionId: "s1",
      flowKind: "chat",
      actionName: "say",
      userId: "alice",
      orgId: DEFAULT_ORG_ID,
      source: "http",
      status: "completed",
      startedAtMs: now,
      state: {},
      version: 0,
      createdAt: now,
      updatedAt: now,
      items: [...items]
    } as RequestRecord;
    await stores.request.set(id, request, "any");
  }
}

function buildRouter(): { router: Router; stores: StoreRegistry } {
  const registry = createFlowRegistry();
  registry.register(
    defineFlow({
      kind: "chat",
      actions: { say: { block: handler({ name: "say", execute: () => ({}) }) } }
    })()
  );
  // Wrapped as the engine wraps them, so the cases' own writes publish the
  // notices a client hears.
  const stores = withChangeBus(createInMemoryStores());
  return { router: createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 }), stores };
}

/** The (request, item) pairs a snapshot of `s1` shows. */
async function snapshotPairs(router: Router, query = ""): Promise<string[]> {
  const res = await router.GET(
    new Request(`http://localhost/api/flows/sessions/s1/state?include_items=true${query}`),
    { params: { path: ["sessions", "s1", "state"] } }
  );
  expect(res.status).toBe(200);
  const { items } = (await res.json()) as { items: OutputItem[] };
  return items.map((i) => `${i.requestId}/${i.id}`).sort();
}

/** One changes read of `s1` with `query` (`&`-prefixed, as the snapshot's). */
async function readChanges(router: Router, query = ""): Promise<SessionChanges> {
  const res = await router.GET(
    new Request(`http://localhost/api/flows/sessions/s1/changes${query === "" ? "" : `?${query.slice(1)}`}`),
    { params: { path: ["sessions", "s1", "changes"] } }
  );
  expect(res.status).toBe(200);
  return (await res.json()) as SessionChanges;
}

/** Every unfinished run under `s1`, following the cursor from `first` as a client does. */
async function everyRun(router: Router, first: SessionChanges): Promise<string[]> {
  let answer = first;
  let ids = answer.runs.map((run) => run.id);
  while (answer.cursor !== undefined) {
    answer = await readChanges(router, `&cursor=${encodeURIComponent(answer.cursor)}`);
    if (answer.restarted === true) ids = [];
    ids.push(...answer.runs.map((run) => run.id));
  }
  return ids;
}

/** The (request, item) pairs one changes read of `s1` answers. */
async function answeredPairs(router: Router, query = ""): Promise<string[]> {
  return (await readChanges(router, query)).items.map((i) => `${i.requestId}/${i.id}`).sort();
}

describe("the changes read answers what the snapshot shows (V2)", () => {
  const shipped = { ...SESSION_CHANGES_LIMITS };
  let router: Router | undefined;

  afterEach(async () => {
    Object.assign(SESSION_CHANGES_LIMITS, shipped);
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  it("answers the same items as a reload, across every item kind", async () => {
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores);

    const snapshot = await snapshotPairs(router);
    // The fixture hides something, or this compares two unfiltered logs.
    expect(snapshot).not.toContain(`${REQ_A}/m_superseded`);
    expect(snapshot).not.toContain(`${REQ_A}/m_hidden`);
    expect(snapshot).not.toContain(`${REQ_A}/t2`);
    expect(snapshot).toContain(`${REQ_A}/m_rerun`);

    expect(await answeredPairs(router)).toEqual(snapshot);
  });

  it("applies the snapshot's own type filter", async () => {
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores);

    const snapshot = await snapshotPairs(router, "&item_types=message,status");
    // The type filter stands in for the visibility rule, as it always has on
    // the snapshot: a named type is shown even when its stamp would hide it,
    // while trace observability is on (as it is outside production).
    expect(snapshot).toEqual(
      [`${REQ_A}/m_hidden`, `${REQ_A}/m_rerun`, `${REQ_A}/status`, `${REQ_B}/m_b`].sort()
    );
    expect(await answeredPairs(router, "&item_types=message,status")).toEqual(snapshot);
  });

  // FIX-3517.
  it("takes one dataType of data items", async () => {
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores);

    for (const [types, shown] of [["data:widget", [`${REQ_A}/data`]], ["data:other", []], ["data", [`${REQ_A}/data`]]] as const) {
      expect(await snapshotPairs(router, `&item_types=${types}`)).toEqual(shown);
      expect(await answeredPairs(router, `&item_types=${types}`)).toEqual(shown);
    }
  });

  // `item_types` is the caller's to write, so naming a type must not open what
  // the client view hides unless trace observability is on (off in production
  // unless `FSDEV_TRACE_OBSERVABILITY=true`).
  describe("naming a client-hidden type in production", () => {
    const savedEnv = { ...process.env };
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      process.env.NODE_ENV = "production";
      warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
      process.env = { ...savedEnv };
      warn.mockRestore();
    });

    const query = "&item_types=message,status,block_trace";

    it("with observability off, filters by type among client-visible items only", async () => {
      delete process.env.FSDEV_TRACE_OBSERVABILITY;
      const built = buildRouter();
      router = built.router;
      await seedSession(built.stores);

      const snapshot = await snapshotPairs(router, query);
      expect(snapshot).toEqual([`${REQ_A}/m_rerun`, `${REQ_A}/status`, `${REQ_B}/m_b`].sort());
      expect(await answeredPairs(router, query)).toEqual(snapshot);
    });

    it("with observability on, a named type is shown whatever its visibility, as before", async () => {
      process.env.FSDEV_TRACE_OBSERVABILITY = "true";
      const built = buildRouter();
      router = built.router;
      await seedSession(built.stores);

      const snapshot = await snapshotPairs(router, query);
      expect(snapshot).toEqual(
        [
          `${REQ_A}/m_hidden`,
          `${REQ_A}/m_rerun`,
          `${REQ_A}/status`,
          `${REQ_A}/t2`,
          `${REQ_B}/m_b`,
          `${REQ_B}/t_b`
        ].sort()
      );
      expect(await answeredPairs(router, query)).toEqual(snapshot);
    });
  });
});

/** Keep one finished request `id` in `s1`, holding `items`, last updated at `updatedAt`. */
async function keepRequest(
  stores: StoreRegistry,
  id: string,
  items: OutputItem[],
  updatedAt: number
): Promise<void> {
  await stores.request.set(
    id,
    {
      id,
      sessionId: "s1",
      flowKind: "chat",
      actionName: "say",
      userId: "alice",
      orgId: DEFAULT_ORG_ID,
      source: "http",
      status: "completed",
      startedAtMs: updatedAt,
      state: {},
      version: 0,
      createdAt: updatedAt,
      updatedAt,
      items
    } as RequestRecord,
    "any"
  );
}

/** Request `requestId`'s one message, at time 0 and index 0, as every request's first item is. */
function reply(requestId: string): OutputItem {
  return item(requestId, `${requestId}_m`, "message", 0, buildBlockInstanceId(requestId, "root", 0), text(requestId));
}

/** The snapshot of `s1`: its read time and its (request, item) pairs in order. */
async function snapshotOf(router: Router): Promise<{ at: unknown; pairs: string[] }> {
  const res = await router.GET(
    new Request("http://localhost/api/flows/sessions/s1/state?include_items=true"),
    { params: { path: ["sessions", "s1", "state"] } }
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { at?: unknown; items: OutputItem[] };
  return { at: body.at, pairs: body.items.map((i) => `${i.requestId}/${i.id}`) };
}

describe("the snapshot hands over to the changes read", () => {
  const shipped = { ...SESSION_CHANGES_LIMITS };
  let router: Router | undefined;

  afterEach(async () => {
    Object.assign(SESSION_CHANGES_LIMITS, shipped);
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  // The store lists a session's requests newest-updated first, so before a
  // tie-breaker two items that share a time and an index swapped whenever the
  // older request was touched. A client sorts with the same comparator.
  it("orders two requests' items that tie on time and index by request id, whichever was updated last", async () => {
    for (const [first, second] of [
      [REQ_A, REQ_B],
      [REQ_B, REQ_A]
    ] as const) {
      const built = buildRouter();
      router = built.router;
      // The session, then both requests replaced by one message each.
      await seedSession(built.stores);
      await keepRequest(built.stores, first, [reply(first)], 100);
      await keepRequest(built.stores, second, [reply(second)], 200);

      const { pairs } = await snapshotOf(router);
      expect(pairs, `${second} updated last`).toEqual([`${REQ_A}/${REQ_A}_m`, `${REQ_B}/${REQ_B}_m`]);
      await disposeFlowApiRouter(router);
      router = undefined;
    }
  });

  // Without `since` the first read reaches back a fixed window (a minute in
  // production). A snapshot that takes longer than that to reach the client
  // would leave an item kept just after it in neither.
  it("answers an item kept just after the snapshot, however long the snapshot took, from the snapshot's `at`", async () => {
    // Both windows shortened, so a 150 ms wait stands in for a snapshot slower
    // than the first read's minute (and than every later read's margin).
    SESSION_CHANGES_LIMITS.firstReadWindowMs = 50;
    SESSION_CHANGES_LIMITS.marginMs = 20;
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores, Date.now() - 60_000);

    const { at, pairs } = await snapshotOf(router);
    expect(typeof at).toBe("number");
    await keepRequest(built.stores, "req_after", [item("req_after", "m_after", "message", 0, buildBlockInstanceId("req_after", "root", 0), text("after"))], Date.now());
    expect(pairs).not.toContain("req_after/m_after");
    // The snapshot took longer to arrive than the first read's window.
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(await answeredPairs(router)).not.toContain("req_after/m_after");
    expect(await answeredPairs(router, `&since=${String(at)}`)).toContain("req_after/m_after");
  });
});

describe("a scan that rows move during", () => {
  const shipped = { ...SESSION_CHANGES_LIMITS };
  let router: Router | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    Object.assign(SESSION_CHANGES_LIMITS, shipped);
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  // More requests changed since the floor than one read of them returns, so
  // the scan reads twice. Between the two reads, a server whose clock runs a
  // few milliseconds behind rewrites the newest request, which moves it down
  // the order. A second page at an offset would then start one row late, and
  // the request it skips is older than every later read's floor, so its line
  // would never be answered.
  it("answers every line when a write moves a row between two reads of one scan", async () => {
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores, Date.now() - 600_000);
    const base = Date.now() - 30_000;
    const ids = Array.from({ length: 25 }, (_, i) => `r${String(i + 1).padStart(2, "0")}`);
    for (const [i, id] of ids.entries()) {
      await keepRequest(built.stores, id, [reply(id)], base + i + 1);
    }

    const list = built.stores.request.list.bind(built.stores.request);
    let ordered = 0;
    vi.spyOn(built.stores.request, "list").mockImplementation(async (options) => {
      if (options?.orderBy === "updatedAt" && ++ordered === 2) {
        const newest = await built.stores.request.get("r25");
        // Now just older than r04: it drops from first to 22nd.
        await built.stores.request.set("r25", { ...newest!, updatedAt: base + 3.5 }, "any");
      }
      return list(options);
    });

    const pairs = await answeredPairs(router);
    expect(ordered).toBeGreaterThanOrEqual(2);
    expect(ids.filter((id) => !pairs.includes(`${id}/${id}_m`))).toEqual([]);
  });

  // A caller with no runs in hand walks every run under the session, a page
  // at a time, to find the unfinished ones. An old run still working has an
  // old update time, so no later read finds it. A run deleted between two
  // pages shifts the runs after it, and a page at an offset would then skip
  // the run that moved onto a page already read: the walk starts again.
  it("names an older unfinished run when another run is deleted between two pages of the walk", async () => {
    const built = buildRouter();
    router = built.router;
    const { stores } = built;
    const longAgo = Date.now() - 3_600_000;
    await seedSession(stores, Date.now() - 600_000);
    // The oldest run is still working. A hundred finished runs are newer.
    await keepRun(stores, "run_old", longAgo, "suspended");
    for (let i = 0; i < 100; i += 1) {
      await keepRun(stores, `run_${String(i).padStart(3, "0")}`, longAgo + 1 + i, "completed");
    }

    const list = stores.session.list.bind(stores.session);
    let opening = 0;
    vi.spyOn(stores.session, "list").mockImplementation(async (options) => {
      const rows = await list(options);
      if (options?.orderBy === "createdAt" && ++opening === 1) {
        // Deleted once the first page is back.
        await stores.session.delete("run_050");
      }
      return rows;
    });

    const runs = await everyRun(router, await readChanges(router));
    expect(opening).toBeGreaterThanOrEqual(2);
    expect(runs).toEqual(["run_old"]);
  });
});

/** Keep run `id` under `s1`, created and last updated at `at`, with one request of `status`. */
async function keepRun(
  stores: StoreRegistry,
  id: string,
  at: number,
  status: RequestRecord["status"]
): Promise<void> {
  await stores.session.set(
    id,
    {
      orgId: DEFAULT_ORG_ID,
      id,
      flowKind: "chat",
      userId: "alice",
      parentSessionId: "s1",
      state: {},
      version: 0,
      createdAt: at,
      updatedAt: at,
      journal: []
    },
    "any"
  );
  await stores.request.set(
    `req_${id}`,
    {
      id: `req_${id}`,
      sessionId: id,
      flowKind: "chat",
      actionName: "say",
      userId: "alice",
      orgId: DEFAULT_ORG_ID,
      source: "http",
      status,
      startedAtMs: at,
      state: {},
      version: 0,
      createdAt: at,
      updatedAt: at
    } as RequestRecord,
    "any"
  );
}

describe("a keyed item emitted again", () => {
  let router: Router | undefined;

  afterEach(async () => {
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  // A keyed item keeps one id through every emission; each emission replaces
  // it, finished, with a later time and index. A view that heard the first
  // copy has to hear the later one too, or it shows the first until a reload.
  it("answers the later copy of a keyed item an earlier answer carried", async () => {
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores, Date.now() - 600_000);
    const owner = buildBlockInstanceId("req_k", "root", 0);
    const plan = (step: number, ts: number, itemIndex: number) =>
      item("req_k", "item_data_keyed:plan", "data", itemIndex, owner, {
        ts,
        dataType: "plan-view",
        value: { step },
        key: "plan"
      });
    const steps = (answer: SessionChanges): number[] =>
      answer.items.flatMap((i) => (i.id === "item_data_keyed:plan" ? [(i as unknown as { value: { step: number } }).value.step] : []));
    const first = Date.now();
    await keepRequest(built.stores, "req_k", [plan(1, first, 1)], first);

    const opening = await readChanges(router);
    expect(steps(opening)).toEqual([1]);
    await keepRequest(built.stores, "req_k", [plan(2, first + 1, 3)], Date.now());
    expect(steps(await readChanges(router, `&since=${opening.at}`))).toEqual([2]);
  });
});

describe("a run waiting to start", () => {
  const shipped = { ...SESSION_CHANGES_LIMITS };
  let router: Router | undefined;

  afterEach(async () => {
    Object.assign(SESSION_CHANGES_LIMITS, shipped);
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  // A run for a child whose last run finished can wait behind another request
  // before it starts. Its request is recorded as working from the moment it is
  // accepted, so a view of the parent that is already open names the child
  // from then, not only once the run starts. The same for a child named by its
  // id and one derived again from its key.
  it.each([
    ["delivered into it by its id", "deliver"],
    ["dispatched to it by the key it was derived from", "spawn"]
  ] as const)("names a child while a run %s waits behind another request", async (_how, action) => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding = false;
    const queued = { policy: "queue", key: "user" } as const;
    const registry = createFlowRegistry();
    registry.register(
      defineFlow({
        kind: "chat",
        actions: {
          hold: {
            concurrency: queued,
            block: handler({
              name: "hold",
              execute: async () => {
                holding = true;
                await held;
                return {};
              }
            })
          },
          deliver: {
            block: dispatcher({
              name: "deliver",
              action: "work",
              inputSchema: z.object({ to: z.string() }),
              session: { id: (input: { to: string }) => input.to },
              payload: () => ({})
            })
          },
          spawn: {
            block: dispatcher({
              name: "spawn",
              action: "work",
              session: { key: () => "child1" },
              payload: () => ({})
            })
          }
        },
        internal: {
          actions: { work: { concurrency: queued, block: handler({ name: "work", execute: () => ({}) }) } }
        }
      })()
    );
    const stores = createInMemoryStores();
    router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
    await seedSession(stores, Date.now() - 600_000);
    const anHourAgo = Date.now() - 3_600_000;
    let child = "child1";
    if (action === "deliver") {
      await keepRun(stores, child, anHourAgo, "completed");
    } else {
      // Derive the child with one run, and let it finish an hour ago.
      expect((await post(router, "spawn", {})).status).toBe(202);
      await until(async () => (await stores.session.list({ parentage: { parentOf: "s1" } })).length === 1, "the child");
      await until(
        async () => (await stores.request.list({})).every((r) => r.status !== "in_progress"),
        "the first run finished"
      );
      const [derived] = await stores.session.list({ parentage: { parentOf: "s1" } });
      child = derived!.id;
      await stores.session.set(child, { ...derived!, updatedAt: anHourAgo }, "any");
    }

    const opening = await readChanges(router);
    expect(opening.runs).toEqual([]);
    expect(opening.cursor).toBeUndefined();
    try {
      // Another request of the same user holds the key the delivered run waits on.
      expect((await post(router, "hold", {})).status).toBe(202);
      await until(() => holding, "the other request holds the key");
      expect((await post(router, action, action === "deliver" ? { to: child } : {})).status).toBe(202);
      await until(
        async () => (await stores.request.list({ sessionId: child })).some((r) => r.status === "in_progress"),
        "the run was accepted"
      );

      const next = await readChanges(router, `&since=${opening.at}&open_runs=${encodeURIComponent("[]")}`);
      expect(next.runs.map((run) => run.id)).toEqual([child]);
    } finally {
      release();
      await until(
        async () => (await stores.request.list({})).every((r) => r.status !== "in_progress"),
        "every request finished"
      );
    }
  });

  // Accepting a request writes the child it runs in, before any check of who
  // is asking has run. Someone else naming the child is refused later, and
  // must not have moved it first.
  it("leaves a child as it was when another user's request for it is accepted", async () => {
    const registry = createFlowRegistry();
    registry.register(
      defineFlow({
        kind: "chat",
        actions: {
          ping: {
            concurrency: { policy: "queue", key: "session" },
            block: handler({ name: "ping", execute: () => ({}) })
          }
        }
      })()
    );
    const stores = createInMemoryStores();
    router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
    await seedSession(stores, Date.now() - 600_000);
    await keepRun(stores, "child1", Date.now() - 3_600_000, "completed");
    const before = (await stores.session.get("child1"))!;

    await router.POST(
      new Request("http://localhost/api/flows/chat/child1/actions/ping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "mallory", input: {} })
      }),
      { params: { path: ["chat", "child1", "actions", "ping"] } }
    );
    await until(
      async () => (await stores.request.list({ sessionId: "child1" })).every((r) => r.status !== "in_progress"),
      "the request was settled"
    );

    const after = (await stores.session.get("child1"))!;
    expect({ version: after.version, updatedAt: after.updatedAt }).toEqual({
      version: before.version,
      updatedAt: before.updatedAt
    });
  });

  // The same person acting for another organization is refused too, later,
  // and must not have moved a child outside that organization first.
  it("leaves a child as it was when its owner's request for it under another organization is accepted", async () => {
    const registry = createFlowRegistry();
    registry.register(
      defineFlow({
        kind: "chat",
        actions: {
          ping: {
            concurrency: { policy: "queue", key: "session" },
            block: handler({ name: "ping", execute: () => ({}) })
          }
        },
        authentication: {
          resolvePrincipal: (context: { request?: Request }) => ({
            userId: "alice",
            orgId: context.request?.headers.get("x-org") ?? DEFAULT_ORG_ID
          })
        }
      })()
    );
    const stores = createInMemoryStores();
    router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
    await seedSession(stores, Date.now() - 600_000);
    await keepRun(stores, "child1", Date.now() - 3_600_000, "completed");
    const before = (await stores.session.get("child1"))!;

    await router.POST(
      new Request("http://localhost/api/flows/chat/child1/actions/ping", {
        method: "POST",
        headers: { "content-type": "application/json", "x-org": "org_other" },
        body: JSON.stringify({ userId: "alice", input: {} })
      }),
      { params: { path: ["chat", "child1", "actions", "ping"] } }
    );
    await until(
      async () => (await stores.request.list({ sessionId: "child1" })).every((r) => r.status !== "in_progress"),
      "the request was settled"
    );

    const after = (await stores.session.get("child1"))!;
    expect({ version: after.version, updatedAt: after.updatedAt }).toEqual({
      version: before.version,
      updatedAt: before.updatedAt
    });
  });

  // The child is read when the request is admitted and again when it is
  // moved. Deleted and created again in between, the id holds another
  // session, which the request was never admitted to; created in between,
  // after admission found nothing under the id, the same. A run held behind
  // another request keeps the child as the move left it until the case looks.
  it.each([
    ["deleted and created again by its owner under another flow instance", true, { flowKind: "notes", flowId: "notes" }],
    ["deleted and created again by its owner, under the same flow", true, { lineageId: "lin_again", createdAt: Date.now() - 1_800_000 }],
    ["created by its owner under another flow instance, after admission found none", false, { flowKind: "notes", flowId: "notes" }]
  ] as const)("leaves a child as it was when it is %s, between the request's admission and the move", async (_how, present, again) => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding = false;
    const queued = { policy: "queue", key: "user" } as const;
    const registry = createFlowRegistry();
    registry.register(
      defineFlow({
        kind: "chat",
        actions: {
          hold: {
            concurrency: queued,
            block: handler({
              name: "hold",
              execute: async () => {
                holding = true;
                await held;
                return {};
              }
            })
          },
          ping: { concurrency: queued, block: handler({ name: "ping", execute: () => ({}) }) }
        }
      })()
    );
    registry.register(defineFlow({ kind: "notes", actions: { ping: { block: handler({ name: "ping", execute: () => ({}) }) } } })());
    const stores = createInMemoryStores();
    router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
    await seedSession(stores, Date.now() - 600_000);
    if (present) await keepRun(stores, "child1", Date.now() - 3_600_000, "completed");

    // Once the request's record is written, which is after its admission read
    // the child and before the move reads it again.
    const set = stores.request.set.bind(stores.request);
    let replaced: SessionRecord | undefined;
    vi.spyOn(stores.request, "set").mockImplementation(async (id, record, mode) => {
      const written = await set(id, record, mode);
      if (replaced === undefined && mode === "absent" && record.sessionId === "child1") {
        if (!present) await keepRun(stores, "child1", Date.now() - 3_600_000, "completed");
        const child = (await stores.session.get("child1"))!;
        await stores.session.delete("child1");
        replaced = { ...child, ...again };
        await stores.session.set("child1", replaced, "any");
        replaced = (await stores.session.get("child1"))!;
      }
      return written;
    });

    try {
      expect((await post(router, "hold", {})).status).toBe(202);
      await until(() => holding, "the other request holds the key");
      const res = await router.POST(
        new Request("http://localhost/api/flows/chat/child1/actions/ping", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId: "alice", input: {} })
        }),
        { params: { path: ["chat", "child1", "actions", "ping"] } }
      );
      expect(res.status).toBe(202);
      await until(() => replaced !== undefined, "the child replaced");
      // Well past the move, and the run still waits behind the other request.
      await new Promise((resolve) => setTimeout(resolve, 50));

      const after = (await stores.session.get("child1"))!;
      expect({ version: after.version, updatedAt: after.updatedAt }).toEqual({
        version: replaced!.version,
        updatedAt: replaced!.updatedAt
      });
    } finally {
      release();
      await until(
        async () => (await stores.request.list({})).every((r) => r.status !== "in_progress"),
        "every request finished"
      );
    }
  });
});

describe("the session a changes read or a snapshot reads", () => {
  let router: Router | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  /** A request of mallory's under `s1`, finished, with one reply. */
  function mallorysRequest(): RequestRecord {
    return {
      id: "req_mallory",
      sessionId: "s1",
      flowKind: "chat",
      actionName: "say",
      userId: "mallory",
      orgId: "org_test",
      source: "http",
      status: "completed",
      startedAtMs: Date.now(),
      state: {},
      version: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      items: [reply("req_mallory")]
    } as RequestRecord;
  }

  /**
   * Read `s1`'s changes or snapshot as `caller`, in an app that authenticates,
   * running `between` once the owner check has read the session and before
   * the route reads it. Returns the response status.
   */
  async function openAcrossTheCheck(
    route: "changes" | "state",
    caller: string,
    seeded: boolean,
    between: (stores: StoreRegistry, checked: SessionRecord | undefined) => Promise<void>
  ): Promise<{ status: number; ran: boolean }> {
    const registry = createFlowRegistry();
    // Two flows under one authentication, so a session of either is one the
    // caller can be admitted to.
    for (const kind of ["chat", "notes"]) {
      registry.register(
        defineFlow({
          kind,
          actions: { say: { block: handler({ name: "say", execute: () => ({}) }) } },
          authentication: {
            resolvePrincipal: (context: { request?: Request }) => {
              const user = context.request?.headers.get("x-user");
              return user == null ? null : { userId: user, orgId: "org_test" };
            }
          }
        })()
      );
    }
    const stores = createInMemoryStores();
    router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
    if (seeded) {
      await seedSession(stores, Date.now() - 600_000);
      await stores.session.set("s1", { ...(await stores.session.get("s1"))!, orgId: "org_test" }, "any");
    }

    const get = stores.session.get.bind(stores.session);
    let ran = false;
    vi.spyOn(stores.session, "get").mockImplementation(async (id) => {
      const found = await get(id);
      if (!ran && id === "s1") {
        ran = true;
        await between(stores, found);
      }
      return found;
    });

    const controller = new AbortController();
    const res = await router.GET(
      new Request(`http://localhost/api/flows/sessions/s1/${route}`, {
        headers: { "x-user": caller },
        signal: controller.signal
      }),
      { params: { path: ["sessions", "s1", route] } }
    );
    controller.abort();
    return { status: res.status, ran };
  }

  // The owner check and the read each read the session. If the id changes
  // hands between the two reads, the read would answer for a session nobody
  // checked.
  it.each(["changes", "state"] as const)(
    "answers the %s only for the session its caller was checked against, though the id changes hands between the two reads",
    async (route) => {
      const opened = await openAcrossTheCheck(route, "alice", true, async (stores, checked) => {
        // Alice's session goes, and mallory's takes its id, with a request of her own.
        await stores.session.delete("s1");
        await stores.session.set("s1", { ...checked!, userId: "mallory", createdAt: Date.now() }, "any");
        await stores.request.set("req_mallory", mallorysRequest(), "any");
      });
      expect(opened).toEqual({ status: 404, ran: true });
    }
  );

  // The same owner's session under another flow instance is another session
  // too, checked against that flow's rules, not the one the check applied.
  it.each(["changes", "state"] as const)(
    "answers the %s only for the session its caller was checked against, though its owner's session of another flow takes the id",
    async (route) => {
      const opened = await openAcrossTheCheck(route, "alice", true, async (stores, checked) => {
        await stores.session.delete("s1");
        await stores.session.set("s1", { ...checked!, flowKind: "notes", flowId: "notes" }, "any");
      });
      expect(opened).toEqual({ status: 404, ran: true });
    }
  );

  it.each(["changes", "state"] as const)("answers the %s for no session that arrived after the check found none", async (route) => {
    // Mallory asks for an id nobody holds, and the check lets the route answer
    // its own 404. Before it does, someone else's session takes the id.
    const opened = await openAcrossTheCheck(route, "mallory", false, async (stores, checked) => {
      expect(checked).toBeUndefined();
      await seedSession(stores);
      await stores.session.set("s1", { ...(await stores.session.get("s1"))!, orgId: "org_test" }, "any");
    });
    expect(opened).toEqual({ status: 404, ran: true });
  });
});

describe("a request the list found, read again by its id", () => {
  const shipped = { ...SESSION_CHANGES_LIMITS };
  let router: Router | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    Object.assign(SESSION_CHANGES_LIMITS, shipped);
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  const said = (requestId: string, value: string): OutputItem =>
    item(requestId, `m_${value}`, "message", 0, buildBlockInstanceId(requestId, "root", 0), text(value));

  // Adapters that keep items apart from the record list requests without
  // them, and the read reads each one it found again by its id. A request
  // id is the caller's to choose: retention can delete the request between
  // the two reads, and another request can take its id. What that one holds
  // is not this session's to answer.
  it.each([
    ["nothing: the request is still there", undefined, ["mine"]],
    ["another user's request", { userId: "mallory" }, []],
    ["a request under another organization", { orgId: "org_other" }, []],
    ["a request in another session", { sessionId: "s2" }, []],
    ["a request under another tenant", { tenantId: "t2" }, []]
  ] as const)("answers a request's items only while its id still holds it; the id taken by %s", async (_by, replacement, expected) => {
    const built = buildRouter();
    router = built.router;
    const { stores } = built;
    await seedSession(stores, Date.now() - 600_000);
    await keepRequest(stores, "req_reused", [said("req_reused", "mine")], Date.now());

    const list = stores.request.list.bind(stores.request);
    vi.spyOn(stores.request, "list").mockImplementation(async (options) => {
      const rows = await list(options);
      // As the SQL adapters answer a list read without `withItems`.
      return options?.withItems === true ? rows : rows.map((row: RequestRecord) => ({ ...row, items: undefined }));
    });
    const get = stores.request.get.bind(stores.request);
    let reads = 0;
    vi.spyOn(stores.request, "get").mockImplementation(async (id) => {
      if (id === "req_reused" && ++reads === 1 && replacement !== undefined) {
        const listed = (await get(id))!;
        await stores.request.delete(id);
        await stores.request.set(
          id,
          { ...listed, ...replacement, createdAt: Date.now(), updatedAt: Date.now(), items: [said(id, "someone else's")] },
          "any"
        );
      }
      return get(id);
    });

    const answer = await readChanges(router);
    expect(reads).toBeGreaterThan(0);
    const texts = answer.items.map((i) => (i as unknown as { content: Array<{ text: string }> }).content[0]!.text);
    expect(texts).toEqual(expected);
  });
});

describe("a run an earlier answer named", () => {
  const shipped = { ...SESSION_CHANGES_LIMITS };
  let router: Router | undefined;

  afterEach(async () => {
    Object.assign(SESSION_CHANGES_LIMITS, shipped);
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  // A run the caller hands back is checked again by key, by its requests.
  // Its requests can outlive its child: a crash leaves one reading as working, and the child goes, or another session takes its id. The run
  // it named then is not under the session any more.
  it.each([
    ["deleted", undefined],
    ["deleted and created again by another user", "mallory"]
  ] as const)("drops a run whose child is %s while its request still reads as working", async (_what, recreatedBy) => {
    const built = buildRouter();
    router = built.router;
    const { stores } = built;
    await seedSession(stores, Date.now() - 600_000);
    await keepRun(stores, "child1", Date.now() - 3_600_000, "in_progress");

    // Found by the walk: nothing about it has moved in an hour.
    const opening = await readChanges(router);
    expect(opening.runs.map((run) => run.id)).toEqual(["child1"]);

    const child = (await stores.session.get("child1"))!;
    await stores.session.delete("child1");
    if (recreatedBy !== undefined) {
      const anHourAgo = Date.now() - 3_600_000;
      await stores.session.set(
        "child1",
        { ...child, userId: recreatedBy, lineageId: "lin_again", createdAt: anHourAgo + 1, updatedAt: anHourAgo + 1 },
        "any"
      );
    }

    const next = await readChanges(router, `&since=${opening.at}&open_runs=${encodeURIComponent(JSON.stringify(["child1"]))}`);
    expect(next.runs).toEqual([]);
    expect((await stores.request.get("req_child1"))?.status).toBe("in_progress");
  });
});

describe("the session a snapshot read", () => {
  let router: Router | undefined;

  afterEach(async () => {
    if (router !== undefined) await disposeFlowApiRouter(router);
    router = undefined;
  });

  /** Read `s1`'s changes with `query`; the response status. */
  async function open(query: string): Promise<number> {
    const res = await router!.GET(new Request(`http://localhost/api/flows/sessions/s1/changes${query}`), {
      params: { path: ["sessions", "s1", "changes"] }
    });
    return res.status;
  }

  // A view reads the snapshot, then follows the session from it with changes
  // reads. A session id can be deleted and used again, here by its own owner:
  // the reads carry on from the snapshot, so they read that session and no
  // later one.
  it("is the one the changes read reads: once the id holds a session created later, it answers 404", async () => {
    const built = buildRouter();
    router = built.router;
    await seedSession(built.stores, Date.now() - 600_000);
    const res = await router.GET(new Request("http://localhost/api/flows/sessions/s1/state"), {
      params: { path: ["sessions", "s1", "state"] }
    });
    const { sessionCreatedAt } = (await res.json()) as { sessionCreatedAt?: number };
    const read = (await built.stores.session.get("s1"))!;
    expect(sessionCreatedAt).toBe(read.createdAt);
    expect(await open(`?session_created_at=${sessionCreatedAt}`)).toBe(200);

    await built.stores.session.delete("s1");
    await seedSession(built.stores);
    expect(await open(`?session_created_at=${sessionCreatedAt}`)).toBe(404);
    // Named by no snapshot, the read answers for whichever session holds the id.
    expect(await open("")).toBe(200);
  });
});

/** Post `action` to `s1` as alice. */
function post(router: Router, action: string, input: unknown): Promise<Response> {
  return router.POST(
    new Request(`http://localhost/api/flows/chat/s1/actions/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", input })
    }),
    { params: { path: ["chat", "s1", "actions", action] } }
  );
}

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
