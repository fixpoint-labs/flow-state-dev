// FIX-3078.
/**
 * Shared conformance suite for the session changes read
 * (`GET /sessions/:sessionId/changes`).
 *
 * The read finds new items and runs by reading the store. What it can see
 * therefore depends on each adapter: which list filters it honours, when it
 * makes an item readable, how it moves a record's update time, how it pages
 * by creation time. This suite drives the real router and a real flow over one
 * adapter's stores, and every adapter runs it from its own package via
 * `@flow-state-dev/engine/testing`, the way the scope store suite runs.
 */
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { SESSION_RUNS_PAGE, type OutputItem, type SessionChanges } from "@flow-state-dev/core/items";
import { createFlowRegistry } from "../../registry/flow-registry";
import {
  createFlowApiRouter,
  disposeFlowApiRouter,
  type FlowApiRouter
} from "../../routes/createFlowApiRouter";
import { SESSION_CHANGES_LIMITS } from "../../routes/session-changes-routes";
import type { RequestRecord, SessionRecord, StoreRegistry } from "../types";

export type CreateSessionChangesConformanceTestsOptions = {
  /** Display name surfaced in the `describe` block, e.g. `"SQLite"`. */
  name: string;
  /** Build fresh stores. Called per test so each case starts empty. */
  createStores: () => StoreRegistry | Promise<StoreRegistry>;
  /**
   * Two registries over one backing store, as two servers sharing a database
   * would hold them. Omitted, the two-server case runs two routers over one
   * registry, which is the only arrangement the in-memory store has.
   */
  createSharedPair?: () => Promise<{
    a: StoreRegistry;
    b: StoreRegistry;
    cleanup?: () => Promise<void> | void;
  }>;
  /**
   * Whether an item a running request keeps can be read before the request
   * finishes. False for the in-memory store, which writes a request's items
   * when it ends.
   */
  itemsReadableWhileRunning: boolean;
  /** Called after each case, e.g. to close database handles. */
  cleanup?: () => Promise<void> | void;
};

const SHIPPED_LIMITS = { ...SESSION_CHANGES_LIMITS };

/** Held answers, released by the case that holds them. */
const holds = new Map<string, () => void>();
const held = new Map<string, Promise<void>>();

function hold(key: string): () => void {
  let release!: () => void;
  held.set(key, new Promise<void>((resolve) => (release = resolve)));
  holds.set(key, release);
  return release;
}

/** What `spawn` takes: the key its child is derived from, and what to say there. */
const spawnInput = z.object({ key: z.string(), text: z.string(), hold: z.string().optional() });
type SpawnInput = z.infer<typeof spawnInput>;

function sayFlow(kind: string, secure = false) {
  const say = handler({
    name: `${kind}-say`,
    execute: async (input, ctx) => {
      const { text, hold: key } = input as { text: string; hold?: string };
      ctx.emit.message(text);
      if (key !== undefined) await held.get(key);
      return {};
    }
  });
  return defineFlow({
    kind,
    actions: {
      say: { block: say },
      // A run under the session: a child derived from a key, as a keyed
      // collection member is.
      spawn: {
        block: dispatcher({
          name: `${kind}-spawn`,
          action: "work",
          inputSchema: spawnInput,
          session: { key: (input: SpawnInput) => input.key },
          payload: (input: SpawnInput) => ({ text: input.text, hold: input.hold })
        })
      }
    },
    internal: { actions: { work: { block: say } } },
    ...(secure
      ? {
          authentication: {
            resolvePrincipal: (context: { request?: Request }) => {
              const user = context.request?.headers.get("x-verified-user");
              return user == null ? null : { userId: user, orgId: "org_test" };
            }
          }
        }
      : {})
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function textOf(item: OutputItem): string | undefined {
  if (item.type !== "message") return undefined;
  const part = (item.content as Array<{ type: string; text?: string }>)[0];
  return part?.text;
}

type ReadQuery = {
  since?: number;
  openRuns?: readonly string[];
  cursor?: string;
  sessionCreatedAt?: number;
  itemTypes?: readonly string[];
};

/** One changes read: its status, and its answer when it is a 200. */
async function readChanges(
  router: FlowApiRouter,
  sessionId: string,
  query: ReadQuery = {},
  headers: Record<string, string> = {}
): Promise<{ status: number; answer: SessionChanges }> {
  const params = new URLSearchParams();
  if (query.since !== undefined) params.set("since", String(query.since));
  if (query.openRuns !== undefined) params.set("open_runs", JSON.stringify(query.openRuns));
  if (query.cursor !== undefined) params.set("cursor", query.cursor);
  if (query.sessionCreatedAt !== undefined) params.set("session_created_at", String(query.sessionCreatedAt));
  if (query.itemTypes !== undefined) params.set("item_types", query.itemTypes.join(","));
  const search = params.toString() === "" ? "" : `?${params.toString()}`;
  const response = await router.GET(
    new Request(`http://localhost/api/flows/sessions/${sessionId}/changes${search}`, { headers }),
    { params: { path: ["sessions", sessionId, "changes"] } }
  );
  const answer = (response.status === 200 ? await response.json() : undefined) as SessionChanges;
  return { status: response.status, answer };
}

/** Every unfinished run, following the cursor to the end as a client does. Returns the ids and the requests it took. */
async function walkAll(
  router: FlowApiRouter,
  sessionId: string,
  first: SessionChanges
): Promise<{ ids: string[]; requests: number }> {
  let answer = first;
  let pending = answer.runs.map((run) => run.id);
  let requests = 1;
  while (answer.cursor !== undefined) {
    answer = (await readChanges(router, sessionId, { cursor: answer.cursor })).answer;
    requests += 1;
    if (answer.restarted === true) pending = [];
    pending.push(...answer.runs.map((run) => run.id));
  }
  return { ids: pending.sort(), requests };
}

async function say(
  router: FlowApiRouter,
  sessionId: string,
  input: { text: string; hold?: string },
  opts: { headers?: Record<string, string> } = {}
): Promise<string> {
  return act(router, sessionId, "say", input, opts);
}

async function act(
  router: FlowApiRouter,
  sessionId: string,
  action: string,
  input: Record<string, unknown>,
  opts: { headers?: Record<string, string> } = {}
): Promise<string> {
  const res = await router.POST(
    new Request(`http://localhost/api/flows/chat/${sessionId}/actions/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...opts.headers },
      body: JSON.stringify({ userId: "alice", input })
    }),
    { params: { path: ["chat", sessionId, "actions", action] } }
  );
  expect(res.status).toBe(202);
  return ((await res.json()) as { request: { id: string } }).request.id;
}

async function finished(stores: StoreRegistry, requestId: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const record = await stores.request.get(requestId);
    if (record !== undefined && record.status !== "in_progress") return;
    if (Date.now() > deadline) throw new Error(`request ${requestId} never finished`);
    await delay(10);
  }
}

async function seedSession(stores: StoreRegistry, id: string, overrides: Partial<SessionRecord> = {}): Promise<void> {
  const now = Date.now();
  const record: SessionRecord = {
    orgId: DEFAULT_ORG_ID,
    id,
    flowKind: "chat",
    userId: "alice",
    state: {},
    version: 0,
    createdAt: now,
    updatedAt: now,
    journal: [],
    ...overrides
  };
  await stores.session.set(record.id, record, "any");
}

async function seedRequest(
  stores: StoreRegistry,
  init: { id: string; sessionId: string; status: RequestRecord["status"] } & Partial<RequestRecord>
): Promise<void> {
  const now = Date.now();
  const record = {
    flowKind: "chat",
    actionName: "say",
    userId: "alice",
    orgId: DEFAULT_ORG_ID,
    source: "http",
    startedAtMs: now,
    state: {},
    version: 0,
    createdAt: now,
    updatedAt: now,
    ...init
  } as RequestRecord;
  await stores.request.set(record.id, record, "any");
  if (record.items === undefined) return;
  // Adapters that keep items apart from the record take them only this way,
  // as the runtime writes them. The filesystem store moves a request's update
  // time when it writes items, so the record is written again last to keep
  // the time the seed names.
  stores.request.persistItems(record.id, record.items);
  await stores.request.flushItems(record.id);
  await stores.request.set(record.id, record, "any");
}

function message(id: string, text: string, itemIndex = 0): OutputItem {
  return {
    id,
    type: "message",
    status: "completed",
    itemIndex,
    role: "assistant",
    content: [{ type: "output_text", text }]
  } as unknown as OutputItem;
}

/** Seed `count` runs under `parent`, each a child session with one request of `status`, created `createdAt + i`. */
async function seedRuns(
  stores: StoreRegistry,
  parent: string,
  prefix: string,
  count: number,
  status: RequestRecord["status"],
  createdAt = Date.now()
): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `${prefix}_${String(i).padStart(3, "0")}`;
    const at = createdAt + i;
    await seedSession(stores, id, { parentSessionId: parent, createdAt: at, updatedAt: at });
    await seedRequest(stores, { id: `req_${id}`, sessionId: id, status, startedAtMs: at, createdAt: at, updatedAt: at });
    ids.push(id);
  }
  return ids;
}

/**
 * `stores` with every run its sessions store returns counted: the rows a list
 * of a parent's runs returns, and each read by key. What one request reads of
 * runs, measured at the store.
 */
function countRunReads(stores: StoreRegistry): { stores: StoreRegistry; listed(): number; keyed(): number; reset(): void } {
  let listed = 0;
  let keyed = 0;
  const session = new Proxy(stores.session, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (key === "list") {
        return async (...args: Parameters<typeof target.list>) => {
          const rows = await target.list(...args);
          const parentage = args[0]?.parentage;
          if (typeof parentage === "object" && parentage !== null) listed += rows.length;
          return rows;
        };
      }
      if (key === "get") {
        return async (id: string) => {
          const record = await target.get(id);
          if (record?.parentSessionId != null) keyed += 1;
          return record;
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  return {
    stores: { ...stores, session },
    listed: () => listed,
    keyed: () => keyed,
    reset: () => {
      listed = 0;
      keyed = 0;
    }
  };
}

/**
 * Register the session changes conformance cases for one adapter.
 *
 * @param options The adapter's stores, and what it can make readable when.
 */
export function createSessionChangesConformanceTests(options: CreateSessionChangesConformanceTestsOptions): void {
  const { name, createStores, createSharedPair, itemsReadableWhileRunning, cleanup } = options;

  describe(`${name} (session changes conformance)`, () => {
    const routers: FlowApiRouter[] = [];

    function router(stores: StoreRegistry): FlowApiRouter {
      const registry = createFlowRegistry();
      registry.register(sayFlow("chat")());
      registry.register(sayFlow("secure", true)());
      const built = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
      routers.push(built);
      return built;
    }

    afterEach(async () => {
      for (const release of holds.values()) release();
      holds.clear();
      held.clear();
      await Promise.all(routers.splice(0).map((r) => disposeFlowApiRouter(r)));
      Object.assign(SESSION_CHANGES_LIMITS, SHIPPED_LIMITS);
      await cleanup?.();
    }, 30_000);

    it("answers a line another request kept since the last answer's `at`", async () => {
      const stores = await createStores();
      const r = router(stores);
      await finished(stores, await say(r, "s1", { text: "opening" }));
      const first = await readChanges(r, "s1");
      expect(first.status).toBe(200);

      await finished(stores, await say(r, "s1", { text: "from another tab" }));
      const next = await readChanges(r, "s1", { since: first.answer.at });
      expect(next.answer.items.map(textOf)).toContain("from another tab");
      expect(next.answer.at).toBeGreaterThanOrEqual(first.answer.at);
    });

    it.runIf(itemsReadableWhileRunning)("answers a line a still-running request kept", async () => {
      const stores = await createStores();
      const r = router(stores);
      await finished(stores, await say(r, "s1", { text: "opening" }));
      const first = await readChanges(r, "s1");

      const release = hold("working");
      const requestId = await say(r, "s1", { text: "said before the hold", hold: "working" });
      const deadline = Date.now() + 3_000;
      let texts: Array<string | undefined> = [];
      while (!texts.includes("said before the hold") && Date.now() < deadline) {
        texts = (await readChanges(r, "s1", { since: first.answer.at })).answer.items.map(textOf);
        await delay(20);
      }
      expect(texts).toContain("said before the hold");
      expect((await stores.request.get(requestId))?.status).toBe("in_progress");
      release();
      await finished(stores, requestId);
    });

    it("reaches back a margin before `since`: a line kept seconds before is answered", async () => {
      const stores = await createStores();
      const r = router(stores);
      const now = Date.now();
      await seedSession(stores, "s1", { createdAt: now - 60_000 });
      await seedRequest(stores, {
        id: "req_before",
        sessionId: "s1",
        status: "completed",
        startedAtMs: now - 2_000,
        createdAt: now - 2_000,
        updatedAt: now - 2_000,
        items: [message("m_before", "kept just before")]
      });
      const { answer } = await readChanges(r, "s1", { since: now });
      expect(answer.items.map(textOf)).toEqual(["kept just before"]);
    });

    it("reads what is recent, never the session's whole history", async () => {
      const stores = await createStores();
      const r = router(stores);
      const old = Date.now() - 10 * 60_000;
      await seedSession(stores, "s1", { createdAt: old });
      await seedRequest(stores, {
        id: "req_old",
        sessionId: "s1",
        status: "completed",
        startedAtMs: old,
        createdAt: old,
        updatedAt: old,
        items: [message("m_old", "ten minutes ago")]
      });
      await seedRequest(stores, { id: "req_new", sessionId: "s1", status: "completed", items: [message("m_new", "just now")] });
      const { answer } = await readChanges(r, "s1");
      expect(answer.items.map(textOf)).toEqual(["just now"]);
    });

    it("tells apart two requests' items that share an id", async () => {
      const stores = await createStores();
      const r = router(stores);
      await seedSession(stores, "s1");
      await seedRequest(stores, { id: "req_a", sessionId: "s1", status: "completed", items: [message("keyed", "from a")] });
      await seedRequest(stores, { id: "req_b", sessionId: "s1", status: "completed", items: [message("keyed", "from b")] });
      const { answer } = await readChanges(r, "s1");
      const byText = new Map(answer.items.map((item) => [textOf(item), item.requestId]));
      expect(byText.get("from a")).toBe("req_a");
      expect(byText.get("from b")).toBe("req_b");
    });

    it("answers a line written by another server on the same store", async () => {
      let a: StoreRegistry;
      let b: StoreRegistry;
      let pairCleanup: (() => Promise<void> | void) | undefined;
      if (createSharedPair !== undefined) ({ a, b, cleanup: pairCleanup } = await createSharedPair());
      else a = b = await createStores();
      try {
        const reading = router(a);
        const writing = router(b);
        await finished(b, await say(writing, "s1", { text: "opening" }));
        const first = await readChanges(reading, "s1");
        await finished(b, await say(writing, "s1", { text: "from the other server" }));
        const next = await readChanges(reading, "s1", { since: first.answer.at });
        expect(next.answer.items.map(textOf)).toContain("from the other server");
      } finally {
        await Promise.all(routers.splice(0).map((r) => disposeFlowApiRouter(r)));
        await pairCleanup?.();
      }
    });

    it("refuses exactly as the session snapshot refuses", async () => {
      const stores = await createStores();
      const r = router(stores);
      await seedSession(stores, "owned", { flowKind: "secure", orgId: "org_test" });
      await finished(stores, await say(r, "tenanted", { text: "hi" }, { headers: { "x-tenant-id": "t1" } }));

      const cases: Array<{ sessionId: string; headers?: Record<string, string> }> = [
        { sessionId: "missing" },
        { sessionId: "tenanted" },
        { sessionId: "tenanted", headers: { "x-tenant-id": "t2" } },
        { sessionId: "owned" },
        { sessionId: "owned", headers: { "x-verified-user": "mallory" } }
      ];
      const refusals: number[] = [];
      for (const { sessionId, headers } of cases) {
        const snapshot = await r.GET(new Request(`http://localhost/api/flows/sessions/${sessionId}/state`, { headers }), {
          params: { path: ["sessions", sessionId, "state"] }
        });
        const read = await readChanges(r, sessionId, {}, headers);
        expect(read.status, sessionId).toBe(snapshot.status);
        refusals.push(read.status);
      }
      // The cases are refusals, not a match on two 200s.
      expect(refusals).toEqual([404, 404, 404, 401, 404]);
      expect((await readChanges(r, "owned", {}, { "x-verified-user": "alice" })).status).toBe(200);
    });

    it("refuses a read that names a session other than the one under the id", async () => {
      const stores = await createStores();
      const r = router(stores);
      await seedSession(stores, "s1", { createdAt: 1_000 });
      expect((await readChanges(r, "s1", { sessionCreatedAt: 1_000 })).status).toBe(200);
      await stores.session.delete("s1");
      await seedSession(stores, "s1", { createdAt: 2_000 });
      expect((await readChanges(r, "s1", { sessionCreatedAt: 1_000 })).status).toBe(404);
    });

    it("answers no request made under the session id by another owner or organization", async () => {
      const stores = await createStores();
      const r = router(stores);
      const now = Date.now();
      await seedSession(stores, "s1", { createdAt: now - 60_000 });
      await seedRequest(stores, { id: "req_mine", sessionId: "s1", status: "completed", items: [message("m_mine", "mine")] });
      await seedRequest(stores, {
        id: "req_user",
        sessionId: "s1",
        status: "completed",
        userId: "mallory",
        items: [message("m_user", "another user's")]
      });
      await seedRequest(stores, {
        id: "req_org",
        sessionId: "s1",
        status: "completed",
        orgId: "org_other",
        items: [message("m_org", "another organization's")]
      });
      await seedRequest(stores, {
        id: "req_waiting",
        sessionId: "s1",
        status: "suspended",
        userId: "mallory",
        startedAtMs: now - 3_600_000,
        createdAt: now - 3_600_000,
        updatedAt: now - 3_600_000,
        items: [message("m_waiting", "another user's, waiting")]
      });
      const { answer } = await readChanges(r, "s1");
      expect(answer.items.map(textOf)).toEqual(["mine"]);
    });

    it("writes nothing: the session and its latest request stay as they were", async () => {
      const stores = await createStores();
      const r = router(stores);
      await finished(stores, await say(r, "s1", { text: "opening" }));
      const before = await stores.session.get("s1");
      await readChanges(r, "s1");
      await readChanges(r, "s1", { since: Date.now(), openRuns: [] });
      expect(await stores.session.get("s1")).toEqual(before);
    });

    it("names a run while it runs, and drops it once it ends, though its child's record never moved", async () => {
      const stores = await createStores();
      const r = router(stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      await seedSession(stores, "run_1", {
        parentSessionId: "s1",
        flowId: "child.flow",
        topic: "topic-1",
        createdAt: longAgo,
        updatedAt: longAgo
      });
      await seedRequest(stores, {
        id: "req_run_1",
        sessionId: "run_1",
        status: "in_progress",
        startedAtMs: longAgo,
        createdAt: longAgo,
        updatedAt: longAgo
      });
      const first = await readChanges(r, "s1");
      expect(first.answer.cursor).toBeUndefined();
      expect(first.answer.runs).toEqual([
        expect.objectContaining({ id: "run_1", parentSessionId: "s1", flowId: "child.flow", topic: "topic-1" })
      ]);

      // The run ends with a write to its request alone: no floor finds it.
      const record = await stores.request.get("req_run_1");
      await stores.request.set("req_run_1", { ...record!, status: "completed" }, "any");
      const next = await readChanges(r, "s1", { since: first.answer.at, openRuns: ["run_1"] });
      expect(next.answer.runs).toEqual([]);
      expect(next.answer.cursor).toBeUndefined();
    });

    it("names a run started since the floor, among the runs it is handed", async () => {
      const stores = await createStores();
      const r = router(stores);
      await seedSession(stores, "s1");
      const first = await readChanges(r, "s1");
      expect(first.answer.runs).toEqual([]);
      const release = hold("running");
      await finished(stores, await act(r, "s1", "spawn", { key: "child", text: "working", hold: "running" }));
      const deadline = Date.now() + 3_000;
      let runs: string[] = [];
      while (runs.length === 0 && Date.now() < deadline) {
        runs = (await readChanges(r, "s1", { since: first.answer.at, openRuns: [] })).answer.runs.map((run) => run.id);
        await delay(20);
      }
      release();
      // The child's run finishes before the store goes: nothing writes after teardown.
      const settled = Date.now() + 3_000;
      while ((await stores.request.list({})).some((record) => record.status === "in_progress") && Date.now() < settled) {
        await delay(20);
      }
      expect(runs).toHaveLength(1);
    });

    it("drops a handed id that is not a run of the session, without reading its status", async () => {
      const stores = await createStores();
      const r = router(stores);
      await seedSession(stores, "s1");
      await seedSession(stores, "s2");
      await seedRuns(stores, "s2", "theirs", 1, "in_progress");
      const { answer } = await readChanges(r, "s1", { since: Date.now(), openRuns: ["theirs_000", "s2", "nothing"] });
      expect(answer.runs).toEqual([]);
    });

    it("pages through more unfinished runs than a page, one page per request, until they are whole", async () => {
      const stores = await createStores();
      const counted = countRunReads(stores);
      const r = router(counted.stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const open = await seedRuns(stores, "s1", "open", SESSION_RUNS_PAGE * 2 + 5, "in_progress", longAgo);
      await seedRuns(stores, "s1", "done", 30, "completed", longAgo + 10_000);

      counted.reset();
      const first = await readChanges(r, "s1");
      expect(first.answer.cursor).toBeDefined();
      const walked = await walkAll(r, "s1", first.answer);
      expect(walked.ids).toEqual(open.sort());
      // No request read more than a page, plus the run each page starts on and one to see past it.
      expect(counted.listed()).toBeLessThanOrEqual(walked.requests * (SESSION_RUNS_PAGE + 2));
    }, 60_000);

    it("never reads more than a page of runs in one request, whatever it is handed", async () => {
      const stores = await createStores();
      const counted = countRunReads(stores);
      const r = router(counted.stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const open = await seedRuns(stores, "s1", "open", SESSION_RUNS_PAGE * 3, "in_progress", longAgo);

      const perRequest = async (query: ReadQuery): Promise<{ listed: number; keyed: number; answer: SessionChanges }> => {
        counted.reset();
        const { answer } = await readChanges(r, "s1", query);
        return { listed: counted.listed(), keyed: counted.keyed(), answer };
      };
      const noFloor = await perRequest({});
      const fiveTimesAPage = await perRequest({ since: Date.now(), openRuns: [...open, ...open.map((id) => `${id}x`), ...open] });
      const cursor = noFloor.answer.cursor!;
      // One after another: the counts are per request.
      const replays = [];
      for (let i = 0; i < 3; i += 1) replays.push(await perRequest({ cursor }));
      for (const read of [noFloor, fiveTimesAPage, ...replays]) {
        expect(read.listed).toBeLessThanOrEqual(SESSION_RUNS_PAGE + 2);
        expect(read.keyed).toBeLessThanOrEqual(SESSION_RUNS_PAGE);
        // More than a page unfinished is never answered as whole.
        expect(read.answer.cursor).toBeDefined();
      }
    }, 60_000);

    it("starts the walk again from page 1 when a cursor has expired, and says so", async () => {
      const stores = await createStores();
      const r = router(stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const open = await seedRuns(stores, "s1", "open", SESSION_RUNS_PAGE + 10, "in_progress", longAgo);
      const first = await readChanges(r, "s1");
      SESSION_CHANGES_LIMITS.cursorTtlMs = 0;
      await delay(5);
      const expired = await readChanges(r, "s1", { cursor: first.answer.cursor! });
      expect(expired.answer.restarted).toBe(true);
      SESSION_CHANGES_LIMITS.cursorTtlMs = SHIPPED_LIMITS.cursorTtlMs;
      const walked = await walkAll(r, "s1", expired.answer);
      expect(walked.ids).toEqual(open.sort());
    }, 60_000);

    // Runs started between pages land in front of the cursor and push the run it names deeper into the read.
    // The read then holds less than a page after that run, which is not the end of the runs.
    it("keeps walking when runs started between pages push the page past the read", async () => {
      const stores = await createStores();
      const r = router(stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const open = await seedRuns(stores, "s1", "open", SESSION_RUNS_PAGE * 2 + 10, "in_progress", longAgo);
      const first = await readChanges(r, "s1");
      expect(first.answer.cursor).toBeDefined();
      for (const count of [1, 3]) {
        const started = await seedRuns(stores, "s1", `new${count}`, count, "in_progress", longAgo + 60_000 * count);
        open.push(...started);
      }
      const walked = await walkAll(r, "s1", first.answer);
      // Every run that was open before the walk began is in it; ones started during it may be too.
      const before = open.filter((id) => id.startsWith("open_"));
      expect(before.filter((id) => !walked.ids.includes(id))).toEqual([]);
    }, 60_000);

    // A session id may hold a dot (a caller names its own) and the cursor's fields are dot-framed.
    it("walks to the end through runs whose ids hold a dot", async () => {
      const stores = await createStores();
      const r = router(stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const open = await seedRuns(stores, "s1", "worker.run", SESSION_RUNS_PAGE + 10, "in_progress", longAgo);
      const first = await readChanges(r, "s1");
      const next = await readChanges(r, "s1", { cursor: first.answer.cursor! });
      expect(next.answer.restarted).toBeUndefined();
      const walked = await walkAll(r, "s1", first.answer);
      expect(walked.ids).toEqual(open.sort());
    }, 60_000);

    // A handed id that holds a comma is one id: read as two, neither is a run, and a still-open run goes missing.
    it("checks a handed run whose id holds a comma by key", async () => {
      const stores = await createStores();
      const r = router(stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const [id] = await seedRuns(stores, "s1", "a,b", 1, "in_progress", longAgo);
      const { answer } = await readChanges(r, "s1", { since: Date.now(), openRuns: [id!] });
      expect(answer.runs.map((run) => run.id)).toEqual([id]);
    });

    it("starts the walk again when the run a page starts on is gone", async () => {
      const stores = await createStores();
      const r = router(stores);
      const longAgo = Date.now() - 60 * 60_000;
      await seedSession(stores, "s1", { createdAt: longAgo });
      const open = await seedRuns(stores, "s1", "open", SESSION_RUNS_PAGE + 10, "in_progress", longAgo);
      const first = await readChanges(r, "s1");
      // Page 1 is the newest runs: delete one it read, in front of the cursor.
      const gone = first.answer.runs[0]!.id;
      await stores.session.delete(gone);
      const next = await readChanges(r, "s1", { cursor: first.answer.cursor! });
      const walked = await walkAll(r, "s1", next.answer);
      expect(walked.ids).toEqual(open.filter((id) => id !== gone).sort());
    }, 60_000);
  });
}
