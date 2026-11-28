/**
 * C4 — the organization boundary on the management surface (FIX-1442).
 *
 * `management-route-auth.test.ts` proved the USER half of this: a caller may
 * only reach records they own. That check passes for the case this file exists
 * for — one person who belongs to two organizations, holding a session id from
 * one of them and asking for it while acting as the other. Same `userId` on
 * both sides, so ownership matches and the record is served across a boundary
 * the app believes it has.
 *
 * So these are refusals, and the point of each is the refusal. Where a test
 * asserts a 200, it is there to show the refusal is not simply "deny
 * everything" — the same caller, in the right organization, still gets served.
 *
 * BR-8 (addressed records), BR-9 (listings), BR-10 (no-auth routes), BR-13
 * (one user, two organizations).
 */
import { describe, expect, it } from "vitest";
import { defineFlow, handler, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { createFlowApiRouter, createFlowRegistry } from "../src";
import { createInMemoryStores } from "../src/host";
import type { RequestRecord, SessionRecord } from "../src/host";
import type { StoreRegistry } from "../src";

/** Identity comes from two verified headers; absent user means anonymous. */
function twoAxisFlow(kind = "secure") {
  return defineFlow({
    kind,
    actions: {
      run: handler({
          name: `${kind}-run`,
          inputSchema: z.object({}),
          outputSchema: z.object({}),
          execute: () => ({})
        })
    },
    authentication: {
      resolvePrincipal: (context) => {
        const user = context.request?.headers.get("x-verified-user");
        if (user === null || user === undefined) return null;
        return {
          userId: user,
          orgId: context.request?.headers.get("x-verified-org") ?? undefined
        };
      }
    }
  })();
}

function openFlow(kind = "open") {
  return defineFlow({
    kind,
    actions: {
      run: handler({
          name: `${kind}-run`,
          inputSchema: z.object({}),
          outputSchema: z.object({}),
          execute: () => ({})
        })
    }
  })();
}

function buildRouter(flows: ReturnType<typeof twoAxisFlow>[]) {
  const registry = createFlowRegistry();
  for (const flow of flows) registry.register(flow);
  const stores = createInMemoryStores();
  return { router: createFlowApiRouter({ registry, stores }), stores };
}

/**
 * The same verified-header identity installed host-level. A cross-flow listing
 * has no `:flowKind` to borrow a resolver from, so it needs this one to
 * identify a caller — and therefore an organization — at all.
 */
function buildRouterWithHostResolver(flows: ReturnType<typeof twoAxisFlow>[]) {
  const registry = createFlowRegistry();
  for (const flow of flows) registry.register(flow);
  const stores = createInMemoryStores();
  const router = createFlowApiRouter({
    registry,
    stores,
    resolvePrincipal: (context) => {
      const user = context.request?.headers.get("x-verified-user");
      if (user === null || user === undefined) return null;
      return {
        userId: user,
        orgId: context.request?.headers.get("x-verified-org") ?? undefined
      };
    }
  });
  return { router, stores };
}

async function seedSession(
  stores: StoreRegistry,
  init: {
    id: string;
    flowKind: string;
    flowId?: string;
    userId: string;
    /**
     * `null` is admitted deliberately: a store that predates the requirement
     * dual-reads as `orgId?: string | null` (BP-030), so `null` is what a
     * legacy row actually holds most of the time, not an exotic case. The
     * record type only says `string`, hence the cast below.
     */
    orgId?: string | null;
  }
): Promise<void> {
  const now = Date.now();
  const record: SessionRecord = {
    id: init.id,
    flowKind: init.flowKind,
    flowId: init.flowId ?? init.flowKind,
    userId: init.userId,
    ...(init.orgId === undefined ? {} : { orgId: init.orgId as string }),
    state: {},
    version: 0,
    createdAt: now,
    updatedAt: now,
    journal: []
  };
  await stores.session.set(record.id, record, "any");
}

async function seedRequest(
  stores: StoreRegistry,
  init: {
    id: string;
    flowKind: string;
    flowId?: string;
    userId: string;
    orgId?: string;
    sessionId?: string;
    tenantId?: string;
    status?: RequestRecord["status"];
  }
): Promise<void> {
  const now = Date.now();
  const record: RequestRecord = {
    id: init.id,
    flowKind: init.flowKind,
    flowId: init.flowId ?? init.flowKind,
    actionName: "run",
    userId: init.userId,
    ...(init.orgId === undefined ? {} : { orgId: init.orgId }),
    ...(init.sessionId === undefined ? {} : { sessionId: init.sessionId }),
    ...(init.tenantId === undefined ? {} : { tenantId: init.tenantId }),
    input: {},
    status: init.status ?? "completed",
    startedAtMs: now,
    createdAt: now,
    updatedAt: now
  } as RequestRecord;
  await stores.request.set(record.id, record, "any");
}

type Router = ReturnType<typeof createFlowApiRouter>;

/** Issue a management request as `user`, optionally acting for `org`. */
function call(
  router: Router,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string[],
  as: { user?: string; org?: string } = {},
  query?: string
): Promise<Response> {
  const request = new Request(
    `http://localhost/api/flows/${path.join("/")}${query === undefined ? "" : `?${query}`}`,
    {
      method,
      headers: {
        "content-type": "application/json",
        ...(as.user === undefined ? {} : { "x-verified-user": as.user }),
        ...(as.org === undefined ? {} : { "x-verified-org": as.org })
      }
    }
  );
  return router[method](request, { params: { path } });
}

describe("C4 · the organization boundary on the management surface", () => {
  describe("BR-8/BR-13 · one user in two organizations", () => {
    it("refuses a session read from the same user acting as another organization", async () => {
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, {
        id: "s1",
        flowKind: "secure",
        userId: "dana",
        orgId: "acme"
      });

      const response = await call(router, "GET", ["sessions", "s1"], {
        user: "dana",
        org: "globex"
      });

      expect(response.status).toBe(403);
    });

    it("serves the same session to the same user in its own organization", async () => {
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, {
        id: "s1",
        flowKind: "secure",
        userId: "dana",
        orgId: "acme"
      });

      const response = await call(router, "GET", ["sessions", "s1"], {
        user: "dana",
        org: "acme"
      });

      expect(response.status).toBe(200);
    });

    it("refuses deleting another organization's session, and leaves it in the store", async () => {
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, {
        id: "s1",
        flowKind: "secure",
        userId: "dana",
        orgId: "acme"
      });

      const response = await call(router, "DELETE", ["sessions", "s1"], {
        user: "dana",
        org: "globex"
      });

      expect(response.status).toBe(403);
      expect(await stores.session.get("s1")).toBeDefined();
    });

    it("refuses reading another organization's session state before emitting content", async () => {
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, {
        id: "s1",
        flowKind: "secure",
        userId: "dana",
        orgId: "acme"
      });

      const response = await call(router, "GET", ["sessions", "s1", "state"], {
        user: "dana",
        org: "globex"
      });

      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("journal");
    });

    it("answers another organization's request as an unused id, so its existence does not leak", async () => {
      // A request id travels in headers, bodies and URLs. A 403 here and a 404
      // for an id nobody used would let another organization probe which ids
      // are real, so both must read the same, as they do for another user.
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedRequest(stores, {
        id: "r1",
        flowKind: "secure",
        userId: "dana",
        orgId: "acme",
        sessionId: "s1"
      });

      const other = await call(router, "GET", ["secure", "requests", "r1", "status"], {
        user: "dana",
        org: "globex"
      });
      const unused = await call(router, "GET", ["secure", "requests", "unused", "status"], {
        user: "dana",
        org: "globex"
      });
      expect(other.status).toBe(404);
      expect(await other.json()).toEqual({ error: 'Request "r1" not found' });
      expect(unused.status).toBe(404);
      expect(await unused.json()).toEqual({ error: 'Request "unused" not found' });

      const owner = await call(router, "GET", ["secure", "requests", "r1", "status"], {
        user: "dana",
        org: "acme"
      });
      expect(owner.status).not.toBe(404);
    });
  });

  describe("BR-9 · listings are scoped to the caller's organization", () => {
    it("omits another organization's sessions from the caller's listing", async () => {
      const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
      await seedSession(stores, { id: "mine", flowKind: "secure", userId: "dana", orgId: "acme" });
      await seedSession(stores, {
        id: "theirs",
        flowKind: "secure",
        userId: "dana",
        orgId: "globex"
      });

      const response = await call(router, "GET", ["sessions"], {
        user: "dana",
        org: "acme"
      });
      const body = (await response.json()) as { sessions: { id: string }[] };

      expect(body.sessions.map((s) => s.id)).toEqual(["mine"]);
    });

    it("cannot be widened by an orgId query parameter", async () => {
      const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
      await seedSession(stores, { id: "mine", flowKind: "secure", userId: "dana", orgId: "acme" });
      await seedSession(stores, {
        id: "theirs",
        flowKind: "secure",
        userId: "dana",
        orgId: "globex"
      });

      const response = await call(
        router,
        "GET",
        ["sessions"],
        { user: "dana", org: "acme" },
        "orgId=globex"
      );
      const body = (await response.json()) as { sessions: { id: string }[] };

      expect(body.sessions.map((s) => s.id)).toEqual(["mine"]);
    });
  });

  describe("BR-14 · records stored before organizations were required", () => {
    it("refuses an unattributed session with migration guidance rather than serving it", async () => {
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, { id: "legacy", flowKind: "secure", userId: "dana" });

      const response = await call(router, "GET", ["sessions", "legacy"], {
        user: "dana",
        org: "acme"
      });
      const body = (await response.json()) as { error: string };

      expect(response.status).toBe(409);
      expect(body.error).toBe("migration-required");
    });

    it("answers another user's unattributed session as an unused id, and keeps the 409 for its owner", async () => {
      // `migration-required` says something about the record: that it exists,
      // and that it predates organizations. That is its owner's to hear.
      // Another user gets what an id nobody has used gets them.
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, { id: "legacy", flowKind: "secure", userId: "dana" });

      const other = await call(router, "GET", ["sessions", "legacy"], { user: "erin", org: "acme" });
      const unused = await call(router, "GET", ["sessions", "unused"], { user: "erin", org: "acme" });
      expect(other.status).toBe(404);
      expect(await other.json()).toEqual({ error: 'Unknown session "legacy"' });
      expect(unused.status).toBe(404);
      expect(await unused.json()).toEqual({ error: 'Unknown session "unused"' });

      const owner = await call(router, "GET", ["sessions", "legacy"], { user: "dana", org: "acme" });
      expect(owner.status).toBe(409);
    });

    it("answers another user's unattributed request, on its status read, as an unused id", async () => {
      // As for a session: the refusal is the owner's to hear.
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedRequest(stores, { id: "legacy", flowKind: "secure", userId: "dana" });

      const other = await call(router, "GET", ["secure", "requests", "legacy", "status"], {
        user: "erin",
        org: "acme"
      });
      const unused = await call(router, "GET", ["secure", "requests", "unused", "status"], {
        user: "erin",
        org: "acme"
      });
      expect(other.status).toBe(404);
      expect(await other.json()).toEqual({ error: 'Request "legacy" not found' });
      expect(unused.status).toBe(404);
      expect(await unused.json()).toEqual({ error: 'Request "unused" not found' });

      const owner = await call(router, "GET", ["secure", "requests", "legacy", "status"], {
        user: "dana",
        org: "acme"
      });
      expect(owner.status).toBe(409);
    });

    it("leaves the unattributed record untouched after refusing it", async () => {
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, { id: "legacy", flowKind: "secure", userId: "dana" });
      const before = await stores.session.get("legacy");

      await call(router, "GET", ["sessions", "legacy"], { user: "dana", org: "acme" });

      expect(await stores.session.get("legacy")).toEqual(before);
    });

    it("withholds unattributed rows from an anonymous listing too, not only an authenticated one", async () => {
      // The listing and the addressed read have to agree. A row the addressed
      // route refuses with `migration-required` must not be handed out by the
      // listing beside it — otherwise the refusal is a formality anyone routes
      // around by listing instead of reading.
      // All three shapes a row can be unattributed in, because the listing has
      // to agree with the addressed read on EVERY one of them. `null` is not an
      // edge case: the legacy shape is dual-read as `orgId?: string | null`
      // (BP-030), so a row written before the requirement holds `null` as often
      // as it holds nothing at all. A whitespace-only id is the third — it is a
      // string, so a presence check admits it, while `isValidOrgId` does not.
      const { router, stores } = buildRouter([twoAxisFlow(), openFlow()]);
      await seedSession(stores, { id: "legacy-missing", flowKind: "open", userId: "u1" });
      await seedSession(stores, {
        id: "legacy-null",
        flowKind: "open",
        userId: "u1",
        orgId: null
      });
      await seedSession(stores, {
        id: "legacy-blank",
        flowKind: "open",
        userId: "u1",
        orgId: "   "
      });
      await seedSession(stores, {
        id: "ok",
        flowKind: "open",
        userId: "u1",
        orgId: DEFAULT_ORG_ID
      });

      const listing = await call(router, "GET", ["sessions"]);
      const body = (await listing.json()) as { sessions: { id: string }[] };

      for (const id of ["legacy-missing", "legacy-null", "legacy-blank"]) {
        const addressed = await call(router, "GET", ["sessions", id]);
        expect(addressed.status, `${id} addressed read`).toBe(409);
      }
      expect(body.sessions.map((s) => s.id)).toEqual(["ok"]);
    });

    it("does not answer an anonymous caller differently for a legacy record than for any other", async () => {
      // The 409 is a refusal that names something about the record, so it is
      // owed only to a caller who has proven who they are. Handed to an
      // anonymous one it is an oracle: probe an id, and 409 tells you a record
      // exists AND that it predates organizations, where an attributed one
      // answers 401. Both must look the same from outside.
      const { router, stores } = buildRouter([twoAxisFlow()]);
      await seedSession(stores, { id: "legacy", flowKind: "secure", userId: "dana" });
      await seedSession(stores, { id: "attributed", flowKind: "secure", userId: "dana", orgId: "acme" });

      const legacy = await call(router, "GET", ["sessions", "legacy"]);
      const attributed = await call(router, "GET", ["sessions", "attributed"]);

      expect(legacy.status).toBe(attributed.status);
      expect(legacy.status).toBe(401);
    });

    it("omits unattributed rows from a listing instead of failing the whole listing", async () => {
      const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
      await seedSession(stores, { id: "legacy", flowKind: "secure", userId: "dana" });
      await seedSession(stores, { id: "ok", flowKind: "secure", userId: "dana", orgId: "acme" });

      const response = await call(router, "GET", ["sessions"], {
        user: "dana",
        org: "acme"
      });
      const body = (await response.json()) as { sessions: { id: string }[] };

      expect(response.status).toBe(200);
      expect(body.sessions.map((s) => s.id)).toEqual(["ok"]);
    });

    // A request record written before organizations were stamped, in a
    // session that carries one, is not given its session's organization:
    // nothing says it was written in this incarnation of the session, which
    // may have been deleted and taken again in another organization. Its owner
    // is told it needs migrating on every request route, the listings withhold
    // it, and another user hears what an unused id gets.
    it("refuses an owner's pre-org request, in a session that has an org, as needing migration, and hides it from anyone else", async () => {
      const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
      await seedSession(stores, { id: "s-old", flowKind: "secure", userId: "dana", orgId: "acme" });
      await seedRequest(stores, { id: "r-old", flowKind: "secure", userId: "dana", sessionId: "s-old", status: "interrupted" });
      const dana = { user: "dana", org: "acme" };
      const erin = { user: "erin", org: "acme" };

      const status = await call(router, "GET", ["secure", "requests", "r-old", "status"], dana);
      expect(status.status).toBe(409);
      expect(((await status.json()) as { error?: string }).error).toBe("migration-required");

      const listed = await call(router, "GET", ["users", "dana", "interrupted-requests"], dana);
      expect(((await listed.json()) as { interrupted: { requestId: string }[] }).interrupted).toEqual([]);

      const otherStatus = await call(router, "GET", ["secure", "requests", "r-old", "status"], erin);
      const unusedStatus = await call(router, "GET", ["secure", "requests", "unused", "status"], erin);
      expect(otherStatus.status).toBe(unusedStatus.status);
      expect(await otherStatus.json()).toEqual({ error: 'Request "r-old" not found' });
      const otherAbort = await call(router, "POST", ["secure", "requests", "r-old", "abort"], erin);
      expect(otherAbort.status).toBe(404);

      const abort = await call(router, "POST", ["secure", "requests", "r-old", "abort"], dana);
      expect(abort.status).toBe(409);
      expect(((await abort.json()) as { error?: string }).error).toBe("migration-required");
      expect((await stores.request.get("r-old"))?.status).toBe("interrupted");
    });

    // An app where every flow is on the default resolver: the route guard
    // checks nothing and no principal reaches the handlers, so each request
    // route and listing has to refuse a pre-org record on its own.
    // The refusal names the record, so it is spent only on a caller in the
    // record's tenant: anyone else hears what an unused id gets, on the
    // stored record and on an in-flight entry alike.
    describe("a pre-org request in another tenant", () => {
      const TENANT = "t_acme";
      /** Status, stream and abort for `requestId`, as `as` in `tenant` (no header when undefined). */
      async function probe(router: Router, flowKind: string, requestId: string, as: { user?: string; org?: string }, tenant: string | undefined) {
        const answers: Record<string, { status: number; body: string }> = {};
        for (const [name, method, tail] of [
          ["status", "GET", "status"],
          ["stream", "GET", "stream"],
          ["abort", "POST", "abort"]
        ] as const) {
          const path = [flowKind, "requests", requestId, tail];
          const response = await router[method](
            new Request(`http://localhost/api/flows/${path.join("/")}`, {
              method,
              headers: {
                "content-type": "application/json",
                ...(tenant === undefined ? {} : { "x-tenant-id": tenant }),
                ...(as.user === undefined ? {} : { "x-verified-user": as.user }),
                ...(as.org === undefined ? {} : { "x-verified-org": as.org })
              }
            }),
            { params: { path } }
          );
          answers[name] = { status: response.status, body: (await response.text()).replaceAll(requestId, "<id>") };
        }
        return answers;
      }

      async function seedPreOrg(stores: StoreRegistry, flowKind: string, userId: string) {
        await seedRequest(stores, { id: "r-old", flowKind, userId, tenantId: TENANT, status: "interrupted" });
        const now = Date.now();
        await stores.activeRequests.register({
          requestId: "r-live", flowKind, flowId: flowKind, actionName: "run", userId, tenantId: TENANT,
          source: "http", startedAt: now, lastHeartbeatAt: now
        });
        return stores.request.get("r-old");
      }

      it.each([
        ["another tenant", "t_globex"],
        ["no tenant header", undefined]
      ] as const)("answers the same user in %s on an authenticating flow as an unused id", async (_label, tenant) => {
        const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
        const stored = await seedPreOrg(stores, "secure", "dana");
        const dana = { user: "dana", org: "acme" };
        const unused = await probe(router, "secure", "unused", dana, tenant);
        expect({
          record: await probe(router, "secure", "r-old", dana, tenant),
          live: await probe(router, "secure", "r-live", dana, tenant)
        }).toEqual({ record: unused, live: unused });
        expect(await stores.request.get("r-old")).toEqual(stored);
      });

      it("answers an anonymous caller in another tenant, in a mixed app, as an unused id on the open flow", async () => {
        const { router, stores } = buildRouter([twoAxisFlow(), openFlow()]);
        const stored = await seedPreOrg(stores, "open", "u1");
        const unused = await probe(router, "open", "unused", {}, "t_globex");
        expect({
          record: await probe(router, "open", "r-old", {}, "t_globex"),
          live: await probe(router, "open", "r-live", {}, "t_globex")
        }).toEqual({ record: unused, live: unused });
        expect(await stores.request.get("r-old")).toEqual(stored);
      });

      it("still tells the same user in the record's tenant it needs migrating", async () => {
        const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
        const stored = await seedPreOrg(stores, "secure", "dana");
        const dana = { user: "dana", org: "acme" };
        for (const requestId of ["r-old", "r-live"]) {
          const answers = await probe(router, "secure", requestId, dana, TENANT);
          expect(Object.values(answers).map((a) => [a.status, (JSON.parse(a.body) as { error?: string }).error])).toEqual([
            [409, "migration-required"],
            [409, "migration-required"],
            [409, "migration-required"]
          ]);
        }
        expect(await stores.request.get("r-old")).toEqual(stored);
      });
    });

    it("refuses a pre-org request on every request route and listing of an app where nothing authenticates", async () => {
      const { router, stores } = buildRouter([openFlow()]);
      await seedSession(stores, { id: "s-old", flowKind: "open", userId: "u1", orgId: DEFAULT_ORG_ID });
      await seedRequest(stores, { id: "r-old", flowKind: "open", userId: "u1", sessionId: "s-old", status: "interrupted" });
      await seedRequest(stores, { id: "r-new", flowKind: "open", userId: "u1", orgId: DEFAULT_ORG_ID, sessionId: "s-old", status: "interrupted" });
      const now = Date.now();
      for (const [requestId, orgId] of [["r-old", undefined], ["r-new", DEFAULT_ORG_ID]] as const) {
        await stores.activeRequests.register({
          requestId, flowKind: "open", flowId: "open", actionName: "run", sessionId: "s-old", userId: "u1",
          ...(orgId === undefined ? {} : { orgId }), source: "http", startedAt: now, lastHeartbeatAt: now
        });
      }
      const stored = await stores.request.get("r-old");
      const send = (method: "GET" | "POST", path: string[], body?: unknown) =>
        router[method](
          new Request(`http://localhost/api/flows/${path.join("/")}`, {
            method,
            headers: { "content-type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
          }),
          { params: { path } }
        );

      // The attributed request beside it is served, so each route reaches the record.
      expect((await send("GET", ["open", "requests", "r-new", "status"])).status).toBe(200);
      const routes: Array<[string, () => Promise<Response>]> = [
        ["status", () => send("GET", ["open", "requests", "r-old", "status"])],
        ["stream", () => send("GET", ["open", "requests", "r-old", "stream"])],
        ["abort", () => send("POST", ["open", "requests", "r-old", "abort"])],
        ["retry", () => send("POST", ["open", "sessions", "s-old", "requests", "r-old", "retry"], {})],
        ["continue", () => send("POST", ["open", "sessions", "s-old", "requests", "r-old", "continue"], {})],
        ["resume", () => send("POST", ["open", "requests", "r-old", "resume"], { suspensionId: "s1", action: "approve" })],
        ["answer", () => send("POST", ["open", "requests", "r-old", "answer"], { suspensionId: "s1", action: "approve" })]
      ];
      const answers: Array<{ name: string; status: number; error?: string }> = [];
      for (const [name, route] of routes) {
        const response = await route();
        const text = await response.text();
        answers.push({ name, status: response.status, error: text.startsWith("{") ? (JSON.parse(text) as { error?: string }).error : undefined });
      }
      expect(answers).toEqual(routes.map(([name]) => ({ name, status: 409, error: "migration-required" })));
      expect(await stores.request.get("r-old")).toEqual(stored);

      const active = (await (await send("GET", ["active-requests"])).json()) as { entries: { requestId: string }[] };
      const interrupted = (await (await send("GET", ["users", "u1", "interrupted-requests"])).json()) as {
        interrupted: { requestId: string }[];
      };
      expect({
        active: active.entries.map((r) => r.requestId).sort(),
        interrupted: interrupted.interrupted.map((r) => r.requestId).sort()
      }).toEqual({ active: ["r-new"], interrupted: ["r-new"] });
    });
  });

  describe("BR-8/BR-13 · the sweep that mutates", () => {
    /**
     * `check-interrupted` is the one management route that WRITES: it marks
     * in-flight requests `interrupted`. It is user-addressed, so ownership
     * matches for a person who belongs to two organizations — which is exactly
     * the shape BR-13 names. A read served across that boundary leaks; a sweep
     * served across it destroys the other organization's running work.
     */
    async function seedStaleRun(
      stores: StoreRegistry,
      init: { requestId: string; userId: string; orgId: string }
    ): Promise<void> {
      await seedRequest(stores, {
        id: init.requestId,
        flowKind: "secure",
        userId: init.userId,
        orgId: init.orgId,
        sessionId: `${init.requestId}-session`,
        status: "in_progress"
      });
      await stores.activeRequests.register({
        requestId: init.requestId,
        flowKind: "secure",
        flowId: "secure",
        actionName: "run",
        sessionId: `${init.requestId}-session`,
        userId: init.userId,
        orgId: init.orgId,
        source: "http",
        input: {},
        startedAt: Date.now() - 600_000,
        lastHeartbeatAt: Date.now() - 600_000
      });
    }

    it("leaves another organization's in-flight request running", async () => {
      const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
      await seedStaleRun(stores, { requestId: "theirs", userId: "dana", orgId: "globex" });

      const response = await call(router, "POST", ["users", "dana", "check-interrupted"], {
        user: "dana",
        org: "acme"
      });
      const body = (await response.json()) as { interrupted: { requestId: string }[] };

      expect(body.interrupted.map((i) => i.requestId)).toEqual([]);
      expect((await stores.request.get("theirs"))?.status).toBe("in_progress");
      expect(await stores.activeRequests.get("theirs")).toBeDefined();
    });

    it("still sweeps the caller's own organization", async () => {
      const { router, stores } = buildRouterWithHostResolver([twoAxisFlow()]);
      await seedStaleRun(stores, { requestId: "mine", userId: "dana", orgId: "acme" });

      const response = await call(router, "POST", ["users", "dana", "check-interrupted"], {
        user: "dana",
        org: "acme"
      });
      const body = (await response.json()) as { interrupted: { requestId: string }[] };

      expect(body.interrupted.map((i) => i.requestId)).toEqual(["mine"]);
      expect((await stores.request.get("mine"))?.status).toBe("interrupted");
    });
  });

  describe("BR-10 · an app with no authentication reads only the default organization", () => {
    it("serves a session stored under the framework default", async () => {
      const { router, stores } = buildRouter([openFlow()]);
      await seedSession(stores, {
        id: "s1",
        flowKind: "open",
        userId: "u1",
        orgId: DEFAULT_ORG_ID
      });

      const response = await call(router, "GET", ["sessions", "s1"]);

      expect(response.status).toBe(200);
    });

    /**
     * The other half of "only". An app with no resolver has exactly one
     * identity — the framework default — and that is what every record it
     * writes is stamped with. A record carrying a DIFFERENT organization was
     * written before the upgrade, from the caller-controlled `body.orgId` this
     * PR removes, so it belongs to an organization nobody here can prove they
     * are in.
     *
     * Without this the open path is the way around BR-8: the record is
     * attributed, so the `migration-required` refusal does not apply to it, and
     * the resolver-less branch returned ALLOWED before ever comparing the
     * organization.
     */
    it("refuses a session stored under some other organization, on the addressed read and the listing alike", async () => {
      // A MIXED app: the open flow is reached anonymously, and some other flow
      // authenticates. That is where this refusal is owed and where it can be
      // enforced — an app in which NOTHING authenticates skips the guard
      // entirely and deliberately (see the sibling test below).
      const { router, stores } = buildRouter([twoAxisFlow(), openFlow()]);
      await seedSession(stores, {
        id: "mine",
        flowKind: "open",
        userId: "u1",
        orgId: DEFAULT_ORG_ID
      });
      await seedSession(stores, {
        id: "pre-upgrade",
        flowKind: "open",
        userId: "u1",
        orgId: "acme"
      });

      const addressed = await call(router, "GET", ["sessions", "pre-upgrade"]);
      const listing = await call(router, "GET", ["sessions"]);
      const body = (await listing.json()) as { sessions: { id: string }[] };

      expect(addressed.status).toBe(403);
      expect(body.sessions.map((s) => s.id)).toEqual(["mine"]);
    });

    /**
     * The deliberate limit of the rule above, pinned so it is a decision and
     * not an oversight.
     *
     * When NOTHING in the app authenticates, the route guard returns before it
     * loads any record — the check it would perform costs a store read on every
     * management request (the DevTool polls these) in an app that will never
     * enforce anything. Skipping it gives up nothing: with no resolver there is
     * no caller identity at all, so every requester is the same anonymous
     * public, and a pre-upgrade row stamped with some other organization is
     * readable by exactly the same people as one stamped with the default.
     * There is no boundary between them to cross.
     *
     * The moment ONE flow authenticates, the two populations separate and the
     * refusal above applies.
     */
    it("does not pay for the check in an app where nothing authenticates at all", async () => {
      const { router, stores } = buildRouter([openFlow()]);
      await seedSession(stores, {
        id: "pre-upgrade",
        flowKind: "open",
        userId: "u1",
        orgId: "acme"
      });

      const addressed = await call(router, "GET", ["sessions", "pre-upgrade"]);

      expect(addressed.status).toBe(200);
    });
  });
});
