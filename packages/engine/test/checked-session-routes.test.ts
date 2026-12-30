/**
 * Session routes that act on the session the owner check admitted the caller
 * to, and on no other.
 *
 * With route-level authentication on, the guard reads the session and checks
 * the caller owns it; the handler then reads it again to do the work. A
 * session id is the caller's to choose and can be deleted and used again, so
 * between those two reads the id can change hands. Each route here must then
 * answer as for an unknown session, never delete, list, read or write the
 * session that now holds the id.
 *
 * Two ways the id can change hands, both covered for every route: the checked
 * session is deleted and another user's created under the id ("taken"), or the
 * guard found no session and one arrived before the handler's read
 * ("arrived").
 *
 * The same table holds each route to one more rule about its session: a
 * session stored with no organization is refused.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  defineFlow,
  defineResource,
  defineResourceCollection,
  handler
} from "@flow-state-dev/core";
import {
  createFlowApiRouter,
  createFlowRegistry,
  disposeFlowApiRouter
} from "../src";
import {
  createInMemoryStores
} from "../src/host";
import type { RequestRecord, SessionRecord } from "../src/host";
import type { StoreRegistry } from "../src";
import { createMemoryBlobStore } from "../src/blobs/memory-blob-store";
import { resourceContentWriter } from "../src/resources/resource-content";
import { routeSubject } from "../src/routes/route-auth";
import { listFlowRoutes, matchFlowRoute } from "../src/routes/router";
import { resourceScopeIds, toIsolationFlow } from "../src/stores/scope-keys";

const ORG = "org_test";
const SESSION = "sess_shared";

const notes = defineResourceCollection({
  scope: "session",
  pattern: "notes/*",
  stateSchema: z.object({ title: z.string().default("") }),
  client: {
    content: { read: true, create: true, update: true, delete: true },
    state: { read: true }
  }
});

/**
 * Kept per user, so a route that reads it under mallory's session reads her
 * rows, not alice's, even though both sessions sit at the same id.
 */
const prefs = defineResourceCollection({
  scope: "user",
  pattern: "prefs/*",
  stateSchema: z.object({ title: z.string().default("") }),
  client: {
    content: { read: true, create: true },
    state: { read: true }
  }
});

const doc = defineResource({
  scope: "session",
  stateSchema: z.object({}),
  content: "the doc",
  client: { content: { read: true } }
});

/** Content that is a file. */
const cover = defineResource({ scope: "session", stateSchema: z.object({}), client: { content: { read: true } } });

/** `text` as a file, saved where the resource keeps it. */
async function saveFile(stores: StoreRegistry, scopeType: "session" | "user", scopeId: string, key: string, text: string) {
  const file = { bytes: new TextEncoder().encode(text), mediaType: "text/plain" };
  await resourceContentWriter(stores).writeFile({ scopeType, scopeId, key }, file, { userId: "alice", orgId: ORG });
}

function build(authenticated: boolean) {
  const flow = defineFlow({
    kind: "guarded",
    actions: {
      run: {
        block: handler({ name: "guarded-run", resources: { notes, doc, prefs, cover }, execute: () => ({}) })
      }
    },
    ...(authenticated
      ? {
          authentication: {
            resolvePrincipal: (context: { request?: Request }) => {
              const user = context.request?.headers.get("x-user");
              return user == null ? null : { userId: user, orgId: ORG };
            }
          }
        }
      : {})
  })();
  const registry = createFlowRegistry();
  registry.register(flow);
  const stores: StoreRegistry = { ...createInMemoryStores(), blobs: createMemoryBlobStore() };
  const router = createFlowApiRouter({
    registry,
    stores,
    staleSweepIntervalMs: 0,
    // Debug routes are in the compare; call() sends no Origin.
    debugEndpointsEnabled: true,
    debugAllowAnonymousLocal: true
  });
  routers.push(router);
  return { router, stores, flow };
}

const routers: ReturnType<typeof createFlowApiRouter>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(routers.splice(0).map((router) => disposeFlowApiRouter(router)));
});

function sessionOf(userId: string, createdAt: number): SessionRecord {
  return {
    id: SESSION,
    flowKind: "guarded",
    userId,
    orgId: ORG,
    state: {},
    version: 0,
    createdAt,
    updatedAt: createdAt,
    journal: []
  };
}

/** A finished request mallory ran in the session that now holds the id. */
function malloryRequest(): RequestRecord {
  return {
    id: "req_mallory",
    flowKind: "guarded",
    actionName: "run",
    userId: "mallory",
    orgId: ORG,
    sessionId: SESSION,
    source: "http",
    status: "completed",
    startedAtMs: 1,
    state: {},
    version: 0,
    createdAt: Date.now(),
    updatedAt: Date.now()
  } as RequestRecord;
}

function call(
  router: ReturnType<typeof createFlowApiRouter>,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string[],
  body?: unknown,
  user = "alice"
): Promise<Response> {
  const init: RequestInit = {
    method,
    headers: { "content-type": "application/json", "x-user": user },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  };
  const request = new Request(`http://localhost/api/flows/${path.join("/")}`, init);
  return router[method](request, { params: { path } });
}

type RouteCase = {
  name: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string[];
  body?: unknown;
  /** What the route answers its own caller when nothing changes hands. */
  okStatus: number;
};

const ROUTES: RouteCase[] = [
  { name: "get_session", method: "GET", path: ["sessions", SESSION], okStatus: 200 },
  { name: "delete_session", method: "DELETE", path: ["sessions", SESSION], okStatus: 204 },
  { name: "list_session_children", method: "GET", path: ["sessions", SESSION, "children"], okStatus: 200 },
  { name: "list_session_requests", method: "GET", path: ["sessions", SESSION, "requests"], okStatus: 200 },
  {
    name: "get_resource_content",
    method: "GET",
    path: ["sessions", SESSION, "resources", "doc", "content"],
    okStatus: 200
  },
  {
    name: "get_collection_item_content",
    method: "GET",
    path: ["sessions", SESSION, "resources", "notes", "n1", "content"],
    okStatus: 200
  },
  {
    name: "get_resource_file",
    method: "GET",
    path: ["sessions", SESSION, "resources", "cover", "file"],
    okStatus: 200
  },
  {
    name: "get_collection_item_file",
    method: "GET",
    path: ["sessions", SESSION, "resources", "notes", "pic", "file"],
    okStatus: 200
  },
  {
    name: "create_collection_item",
    method: "POST",
    path: ["sessions", SESSION, "resources", "notes"],
    body: { topic: "n2", content: "alice's new note" },
    okStatus: 201
  },
  {
    name: "update_resource_content",
    method: "PATCH",
    path: ["sessions", SESSION, "resources", "notes", "n1", "content"],
    body: { content: "alice's edit" },
    okStatus: 200
  },
  {
    name: "delete_collection_item",
    method: "DELETE",
    path: ["sessions", SESSION, "resources", "notes", "n1"],
    okStatus: 200
  },
  {
    name: "patch_session_metadata",
    method: "PATCH",
    path: ["sessions", SESSION, "metadata"],
    body: { title: "alice's title" },
    okStatus: 200
  },
  { name: "get_session_state", method: "GET", path: ["sessions", SESSION, "state"], okStatus: 200 },
  { name: "session_changes", method: "GET", path: ["sessions", SESSION, "changes"], okStatus: 200 },
  {
    name: "list_collection_state",
    method: "GET",
    path: ["sessions", SESSION, "resources", "notes"],
    okStatus: 200
  },
  {
    name: "get_collection_item_state",
    method: "GET",
    path: ["sessions", SESSION, "resources", "notes", "n1"],
    okStatus: 200
  },
  { name: "get_resource_manifest", method: "GET", path: ["sessions", SESSION, "manifest"], okStatus: 200 },
  {
    name: "debug_list_resources",
    method: "GET",
    path: ["sessions", SESSION, "debug", "resources"],
    okStatus: 200
  },
  {
    name: "debug_list_suspensions",
    method: "GET",
    path: ["sessions", SESSION, "debug", "suspensions"],
    okStatus: 200
  },
  {
    name: "debug_list_collection_items",
    method: "GET",
    path: ["sessions", SESSION, "debug", "resources", "notes", "items"],
    okStatus: 200
  },
  {
    name: "debug_get_resource_content",
    method: "GET",
    path: ["sessions", SESSION, "debug", "resources", "doc", "content"],
    okStatus: 200
  },
  {
    name: "debug_get_collection_item_content",
    method: "GET",
    path: ["sessions", SESSION, "debug", "resources", "notes", "n1", "content"],
    okStatus: 200
  }
];

function sessionAddressedRouteKinds(): string[] {
  const kinds = new Set<string>();
  for (const route of listFlowRoutes()) {
    const sample = route.pattern.replace(/[:*](\w+)/g, (_, name: string) => `sample-${name}`);
    const parsed = matchFlowRoute(route.method, sample);
    if (parsed.kind !== route.kind) {
      throw new Error(`sample path for ${route.method} ${route.pattern} parsed as "${parsed.kind}"`);
    }
    if (routeSubject(parsed).kind === "session") kinds.add(route.kind);
  }
  return [...kinds].sort();
}

const SESSION_ADDRESSED_ROUTE_KINDS = sessionAddressedRouteKinds();

describe("every session-addressed route is held to the compare", () => {
  it("finds the session-addressed routes from the guard's classification", () => {
    // Guards the derivation itself: an empty set would pass the check below.
    expect(SESSION_ADDRESSED_ROUTE_KINDS.length).toBeGreaterThan(0);
  });

  it("has a row for every route the guard classifies as session-addressed", () => {
    const covered = new Set(ROUTES.map((route) => route.name));
    const missing = SESSION_ADDRESSED_ROUTE_KINDS.filter((kind) => !covered.has(kind));
    expect(missing, "session-addressed routes with no row in ROUTES").toEqual([]);
  });

  it("calls the route each row is named for", () => {
    const misnamed = ROUTES.filter(
      (route) => matchFlowRoute(route.method, `/${route.path.join("/")}`).kind !== route.name
    ).map((route) => route.name);
    expect(misnamed, "rows whose path reaches another route").toEqual([]);
  });

  it("has no row for a route that is not session-addressed", () => {
    const kinds = new Set(SESSION_ADDRESSED_ROUTE_KINDS);
    const stale = ROUTES.map((route) => route.name).filter((name) => !kinds.has(name));
    expect(stale, "rows for routes the guard does not treat as session-addressed").toEqual([]);
  });
});

/**
 * Alice's session with one note in it, written through the route as she
 * would, plus mallory's request and child to be served if the id changes
 * hands. With `none`, the note is kept and the session record removed. Mallory's rows carry her owner, so a route that serves them read the
 * session that is hers.
 */
async function seed(router: ReturnType<typeof createFlowApiRouter>, stores: StoreRegistry, owner: "alice" | "none") {
  await stores.request.set("req_mallory", malloryRequest(), "any");
  await stores.session.set(
    "child_mallory",
    { ...sessionOf("mallory", Date.now()), id: "child_mallory", parentSessionId: SESSION },
    "any"
  );
  await stores.session.set(SESSION, sessionOf("alice", Date.now() - 60_000), "any");
  const created = await call(router, "POST", ["sessions", SESSION, "resources", "notes"], {
    topic: "n1",
    content: "alice's note"
  });
  expect(created.status).toBe(201);
  // The debug content read serves stored bytes, not doc's declared default.
  await stores.content.set("session", SESSION, "doc", "alice's doc");
  await stores.resourceState.set("session", SESSION, "notes/pic", { title: "" }, "any");
  await saveFile(stores, "session", SESSION, "notes/pic", "alice's picture");
  await saveFile(stores, "session", SESSION, "cover", "alice's cover");
  // No session at the id, but the note stays under it, so a route that read
  // the session arriving there has an item to serve.
  if (owner === "none") await stores.session.delete(SESSION);
}

/**
 * Once the guard has read the session at `SESSION` (alice's, or none), the
 * id is mallory's before the handler reads it.
 */
function handIdToMallory(stores: StoreRegistry, afterReads = 1): { changed: () => boolean } {
  const get = stores.session.get.bind(stores.session);
  const set = stores.session.set.bind(stores.session);
  const remove = stores.session.delete.bind(stores.session);
  let changed = false;
  let reads = 0;
  vi.spyOn(stores.session, "get").mockImplementation(async (id) => {
    const found = await get(id);
    if (!changed && id === SESSION && ++reads === afterReads) {
      changed = true;
      if (found !== undefined) await remove(id);
      await set(id, sessionOf("mallory", Date.now()), "absent");
    }
    return found;
  });
  return { changed: () => changed };
}

/**
 * Routes that go on to read the session's resources after their checked read.
 * `leak` is what the response shows of mallory's row when it served it; by
 * default her row's own text, for the routes that show only a count, the
 * count of a collection alice never wrote to.
 */
const LATE_ROUTES: (Pick<RouteCase, "name" | "path"> & { leak?: RegExp })[] = [
  { name: "get_session_state", path: ["sessions", SESSION, "state"], leak: /"prefs":\{"count":1\}/ },
  { name: "list_collection_state", path: ["sessions", SESSION, "resources", "prefs"] },
  { name: "get_collection_item_state", path: ["sessions", SESSION, "resources", "prefs", "p1"] },
  {
    name: "get_collection_item_content",
    path: ["sessions", SESSION, "resources", "prefs", "p1", "content"]
  },
  { name: "get_collection_item_file", path: ["sessions", SESSION, "resources", "prefs", "p2", "file"] },
  {
    name: "debug_list_resources",
    path: ["sessions", SESSION, "debug", "resources"],
    leak: /"primaryName":"prefs"[^}]*"itemCount":1[,}]/
  },
  {
    name: "debug_list_collection_items",
    path: ["sessions", SESSION, "debug", "resources", "prefs", "items"]
  },
  {
    name: "debug_get_collection_item_content",
    path: ["sessions", SESSION, "debug", "resources", "prefs", "p1", "content"]
  }
];

describe("a session route reads resources under the session it checked, not one read again", () => {
  // The guard and the handler both read alice's session; the id is mallory's
  // from the read after. A route that reads the session a third time to find
  // its user rows reads mallory's.
  for (const route of LATE_ROUTES) {
    it(`${route.name} serves none of the user rows of a session that took the id later`, async () => {
      const { router, stores, flow } = build(true);
      await seed(router, stores, "alice");
      // Mallory's own row in this flow's user scope, where her runs write it.
      for (const id of resourceScopeIds({ userId: "mallory", orgId: ORG }, toIsolationFlow(flow), "user")) {
        await stores.resourceState.set("user", id, "prefs/p1", { title: "mallory's pref" }, "any");
        await stores.content.set("user", id, "prefs/p1", "mallory's pref");
        await stores.resourceState.set("user", id, "prefs/p2", { title: "" }, "any");
        await saveFile(stores, "user", id, "prefs/p2", "mallory's pref");
      }
      handIdToMallory(stores, 2);

      const res = await call(router, "GET", route.path);

      expect(await res.text()).not.toMatch(route.leak ?? /mallory's pref/);
    });
  }
});

describe("a session route acts only on the session the owner check admitted the caller to", () => {
  for (const scenario of ["taken", "arrived"] as const) {
    describe(
      scenario === "taken"
        ? "the checked session was deleted and another user's created under the id"
        : "the check found no session and another user's arrived under the id",
      () => {
        for (const route of ROUTES) {
          it(`${route.name} answers as for an unknown session and changes nothing`, async () => {
            const { router, stores } = build(true);
            await seed(router, stores, scenario === "taken" ? "alice" : "none");
            const notesBefore = await stores.resourceState.getAll("session", SESSION);
            const contentBefore = await stores.content.getAll("session", SESSION);
            const swap = handIdToMallory(stores);

            const res = await call(router, route.method, route.path, route.body);

            expect(swap.changed()).toBe(true);
            expect(res.status).toBe(404);
            const text = await res.text();
            // Nothing of mallory's session reached alice.
            expect(text).not.toContain("req_mallory");
            expect(text).not.toContain("child_mallory");
            expect(text).not.toContain('"mallory"');
            vi.restoreAllMocks();
            // Mallory's session is still hers, and its content as it was.
            const held = await stores.session.get(SESSION);
            expect(held?.userId).toBe("mallory");
            expect(await stores.resourceState.getAll("session", SESSION)).toEqual(notesBefore);
            expect(await stores.content.getAll("session", SESSION)).toEqual(contentBefore);
          });
        }
      }
    );
  }

  // The control for every case above: the same route, the same caller, the
  // same session, nothing changing hands, answers as it always has.
  for (const route of ROUTES) {
    it(`${route.name} still serves the checked session's owner`, async () => {
      const { router, stores } = build(true);
      await seed(router, stores, "alice");
      const res = await call(router, route.method, route.path, route.body);
      try {
        expect(res.status).toBe(route.okStatus);
      } finally {
        // The stream route answers with an open stream whose loop polls the
        // stores until the reader goes away; disposing the router does not
        // stop it. Cancelling the unread body ends it, and is a no-op for
        // every other route.
        await res.body?.cancel();
      }
    });
  }

  // The framework default resolver checks nothing, so there is nothing to
  // compare against and nothing changes for an app on it.
  for (const route of ROUTES) {
    it(`${route.name} is unchanged on the framework default resolver`, async () => {
      const { router, stores } = build(false);
      await seed(router, stores, "alice");
      const res = await call(router, route.method, route.path, route.body);
      try {
        expect(res.status).toBe(route.okStatus);
      } finally {
        // The stream route answers with an open stream whose loop polls the
        // stores until the reader goes away; disposing the router does not
        // stop it. Cancelling the unread body ends it, and is a no-op for
        // every other route.
        await res.body?.cancel();
      }
    });
  }
});

/**
 * Such a row predates organizations, and nothing says whose it is. The guard
 * refuses it where some flow authenticates; where none does the guard reads
 * nothing, so each route has to. The debug routes are a diagnostic, where a
 * legacy row still lists.
 */
describe("a session stored with no organization is refused where nothing authenticates", () => {
  for (const route of ROUTES.filter(({ name }) => !name.startsWith("debug_"))) {
    it(`${route.name} answers migration-required and changes nothing`, async () => {
      const { router, stores } = build(false);
      await seed(router, stores, "alice");
      const { orgId: _orgId, ...unattributed } = sessionOf("alice", Date.now() - 60_000);
      await stores.session.set(SESSION, unattributed as SessionRecord, "any");
      const notesBefore = await stores.resourceState.getAll("session", SESSION);
      const contentBefore = await stores.content.getAll("session", SESSION);

      const res = await call(router, route.method, route.path, route.body);

      expect(await stores.resourceState.getAll("session", SESSION)).toEqual(notesBefore);
      expect(await stores.content.getAll("session", SESSION)).toEqual(contentBefore);
      expect(await stores.session.get(SESSION)).toMatchObject(unattributed);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: "migration-required" });
    });
  }
});
