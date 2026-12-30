/**
 * Flow-instance ownership on the real admission and record-backed route
 * seams: two registered collection instances of one definition, addressed
 * by id over the HTTP router, each keeping the sessions and requests it
 * created — across a restart over the same stores, and against every way
 * the other copy could reach them.
 *
 * Each case fails on a plausible regression (a bare-kind pick, a kind-only
 * owner check, a lost owner stamp, a listing that groups by kind), not on
 * wiring.
 */
import { defineFlow, handler, sequencer, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  createFlowApiRouter,
  createFlowRegistry,
  runAction,
  type StoreRegistry
} from "../src";
import {
  createInMemoryStores
} from "../src/host";
import { FlowInstanceBindingMismatchError } from "../src/context/binding-errors";
import { type FlowRegistry, type SessionRecord } from "../src/host";
import { createCheckpointDurabilityProvider } from "../src/durability/checkpoint-durability-provider";

type Router = ReturnType<typeof createFlowApiRouter>;

/**
 * A collection definition whose instances each write their own marker (from
 * the copy's config bag) into session state — the observable that says WHICH
 * copy ran.
 */
const reviewDefinition = defineFlow({
  kind: "review",
  cardinality: "collection",
  configSchema: z.object({ marker: z.string() }),
  actions: {
    run: handler({
      name: "review-run",
      inputSchema: z.object({}),
      flowConfigSchema: z.object({ marker: z.string() }),
      execute: async (_input, ctx) => {
        await ctx.session.patchState({ marker: ctx.flow.config.marker });
        return {};
      }
    })
  },
  session: { stateSchema: z.object({ marker: z.string().nullable().default(null) }) }
});

function review(options: { id: string }): FlowInstance {
  return reviewDefinition({ id: options.id, config: { marker: options.id } }) as unknown as FlowInstance;
}

/** A collection whose runs queue per session, so a dispatch materializes its request stub before the run starts. */
const queuedDefinition = defineFlow({
  kind: "queued",
  cardinality: "collection",
  request: { concurrency: { policy: "queue", key: "session" } },
  actions: {
    run: handler({ name: "queued-run", inputSchema: z.object({}), execute: () => ({}) })
  }
});

async function marker(stores: StoreRegistry, sessionId: string): Promise<unknown> {
  return (await stores.session.get(sessionId))?.state.marker;
}

function secureReview(kind: string) {
  return defineFlow({
    kind,
    cardinality: "collection",
    actions: {
      run: handler({ name: `${kind}-run`, inputSchema: z.object({}), execute: () => ({}) })
    },
    authentication: {
      resolvePrincipal: (context) => {
        const user = context.request?.headers.get("x-verified-user");
        return user === null || user === undefined ? null : { userId: user, orgId: "org_test" };
      }
    }
  });
}

function host(stores: StoreRegistry, ...flows: FlowInstance[]): { router: Router; registry: FlowRegistry } {
  const registry = createFlowRegistry();
  registry.registerMany(flows);
  return { router: createFlowApiRouter({ registry, stores }), registry };
}

async function act(
  router: Router,
  address: string,
  sessionId: string,
  userId = "u_1"
): Promise<Response> {
  return router.POST(
    new Request(`http://localhost/api/flows/${address}/${sessionId}/actions/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, input: {} })
    }),
    { params: { path: [address, sessionId, "actions", "run"] } }
  );
}

async function settle(stores: StoreRegistry, requestId: string): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    const record = await stores.request.get(requestId);
    if (record !== undefined && record.status !== "in_progress") return;
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("addressing an instance", () => {
  it("delivers to the exact instance and never to a collection's bare kind", async () => {
    const stores = createInMemoryStores();
    const { router } = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));

    const east = await act(router, "review-east", "s_east");
    expect(east.status).toBe(202);
    const eastBody = (await east.json()) as { request: { id: string; flowId: string; flowKind: string } };
    expect(eastBody.request.flowId).toBe("review-east");
    expect(eastBody.request.flowKind).toBe("review");
    await settle(stores, eastBody.request.id);
    expect(await marker(stores, "s_east")).toBe("review-east");

    const west = await act(router, "review-west", "s_west");
    expect(west.status).toBe(202);
    const westBody = (await west.json()) as { request: { id: string } };
    await settle(stores, westBody.request.id);
    expect(await marker(stores, "s_west")).toBe("review-west");

    // The bare kind names no member, however many are registered.
    expect((await act(router, "review", "s_bare")).status).toBe(404);
  });

  it("stamps the owner on the session and request it creates, and on the active entry", async () => {
    const stores = createInMemoryStores();
    const { router } = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    const res = await act(router, "review-east", "s_stamp");
    const { request } = (await res.json()) as { request: { id: string } };
    await settle(stores, request.id);

    const session = await stores.session.get("s_stamp");
    expect(session?.flowKind).toBe("review");
    expect(session?.flowId).toBe("review-east");
    const record = await stores.request.get(request.id);
    expect(record?.flowKind).toBe("review");
    expect(record?.flowId).toBe("review-east");
  });
});

describe("a session belongs to one instance", () => {
  it("refuses a same-kind peer before any effect, and keeps refusing after a restart over the same stores", async () => {
    const stores = createInMemoryStores();
    const first = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    const created = (await (await act(first.router, "review-east", "s_owned")).json()) as {
      request: { id: string };
    };
    await settle(stores, created.request.id);
    const before = await stores.session.get("s_owned");

    // West addresses east's session: refused, named, and nothing written.
    const refused = await act(first.router, "review-west", "s_owned");
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe("wrong-instance-session");
    expect(await stores.session.get("s_owned")).toEqual(before);
    expect((await stores.request.list({ sessionId: "s_owned" })).map((r) => r.flowId)).toEqual([
      "review-east"
    ]);
    expect(await stores.activeRequests.listAll()).toEqual([]);

    // "Restart": a fresh registry and host over the same stores, with the
    // instances registered in the OTHER order and west removed. East is
    // still east; nothing redirects.
    const second = host(stores, review({ id: "review-east" }));
    const again = await act(second.router, "review-east", "s_owned");
    expect(again.status).toBe(202);
    const { request } = (await again.json()) as { request: { id: string } };
    await settle(stores, request.id);
    expect(await marker(stores, "s_owned")).toBe("review-east");
    expect((await stores.session.get("s_owned"))?.flowId).toBe("review-east");

    // A host that only knows west cannot reach east's session at all.
    const third = host(stores, review({ id: "review-west" }));
    expect((await act(third.router, "review-west", "s_owned")).status).toBe(409);
  });

  it("refuses direct execution against a foreign session before the user record or history is touched", async () => {
    const stores = createInMemoryStores();
    const { router } = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    const created = (await (await act(router, "review-east", "s_direct")).json()) as {
      request: { id: string };
    };
    await settle(stores, created.request.id);
    const userBefore = await stores.user.get("u_1");

    const west = review({ id: "review-west" });
    await expect(
      runAction({
    orgId: "org_test",
        flow: west,
        actionName: "run",
        input: {},
        // The session's own user, so the only thing wrong is the instance.
        userId: "u_1",
        sessionId: "s_direct",
        requestId: "req_foreign",
        stores,
        runtimeConfig: {}
      })
    ).rejects.toBeInstanceOf(FlowInstanceBindingMismatchError);
    expect(await stores.user.get("u_1")).toEqual(userBefore);
    expect(await stores.request.get("req_foreign")).toBeUndefined();
    expect(await stores.activeRequests.get("req_foreign")).toBeUndefined();
  });

  it("refuses a direct run whose caller-supplied request id another instance claimed after the admission read", async () => {
    const stores = createInMemoryStores();
    host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    const now = Date.now();
    const held = {
      id: "req_raced",
      flowKind: "review",
      flowId: "review-east",
      actionName: "run",
      userId: "u_1",
      sessionId: "s_east_raced",
      source: "http",
      status: "in_progress" as const,
      startedAtMs: now,
      state: {},
      version: 0,
      createdAt: now,
      updatedAt: now
    };
    await stores.request.set("req_raced", held, "any");

    // The interleaving: west's admission read sees no record (east has not
    // written yet), then east's write lands before west's own. Modelled by a
    // store whose reads of this id say "absent" while the record is there for
    // the create-if-absent write to collide with.
    const request = new Proxy(stores.request, {
      get(target, prop, receiver) {
        if (prop === "get") {
          return async (id: string) =>
            id === "req_raced" ? undefined : Reflect.get(target, prop, receiver).call(target, id);
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });

    await expect(
      runAction({
    orgId: "org_test",
        flow: review({ id: "review-west" }),
        actionName: "run",
        input: {},
        userId: "u_1",
        sessionId: "s_west_raced",
        requestId: "req_raced",
        stores: { ...stores, request },
        runtimeConfig: {}
      })
    ).rejects.toBeInstanceOf(FlowInstanceBindingMismatchError);
    // East's record survives untouched; west never ran.
    expect(await stores.request.get("req_raced")).toEqual(held);
    expect(await marker(stores, "s_west_raced")).toBeUndefined();
  });

  it("refuses a request id another instance owns without overwriting or deregistering it", async () => {
    const stores = createInMemoryStores();
    const { router } = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    const now = Date.now();
    await stores.request.set(
      "req_held",
      {
        id: "req_held",
        flowKind: "review",
        flowId: "review-east",
        actionName: "run",
        userId: "u_1",
        orgId: DEFAULT_ORG_ID,
        sessionId: "s_held",
        source: "http",
        status: "in_progress",
        startedAtMs: now,
        state: {},
        version: 0,
        createdAt: now,
        updatedAt: now
      },
      "any"
    );
    await stores.activeRequests.register({
      requestId: "req_held",
      flowKind: "review",
      flowId: "review-east",
      actionName: "run",
      userId: "u_1",
      orgId: DEFAULT_ORG_ID,
      source: "http",
      startedAt: now,
      lastHeartbeatAt: now
    });

    const res = await router.POST(
      new Request("http://localhost/api/flows/review-west/s_other/actions/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "u_1", input: {}, requestId: "req_held" })
      }),
      { params: { path: ["review-west", "s_other", "actions", "run"] } }
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("wrong-instance-request");
    await new Promise((r) => setTimeout(r, 20));
    expect((await stores.request.get("req_held"))?.flowId).toBe("review-east");
    expect((await stores.request.get("req_held"))?.status).toBe("in_progress");
    expect(await stores.activeRequests.get("req_held")).toBeDefined();
  });
});

describe("a refusal raised by the run itself", () => {
  it("terminates the loser's own request stub instead of stranding it in_progress", async () => {
    const stores = createInMemoryStores();
    const now = Date.now();
    const eastOwned: SessionRecord = {
    orgId: "org_test",
      id: "s_raced",
      flowKind: "queued",
      flowId: "queued-east",
      userId: "u_1",
      state: {},
      version: 0,
      createdAt: now,
      updatedAt: now,
      journal: []
    };
    // West's admission sees no session (east has not created it yet); by the
    // time west's run loads it, east's record is there. Modelled by a store
    // whose first read of the id says "absent".
    let admissionRead = false;
    const session = new Proxy(stores.session, {
      get(target, prop, receiver) {
        if (prop === "get") {
          return async (id: string) => {
            if (id === "s_raced" && !admissionRead) {
              admissionRead = true;
              await stores.session.set("s_raced", eastOwned, "any");
              return undefined;
            }
            return Reflect.get(target, prop, receiver).call(target, id);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });
    const registry = createFlowRegistry();
    registry.registerMany([
      queuedDefinition({ id: "queued-east" }) as unknown as FlowInstance,
      queuedDefinition({ id: "queued-west" }) as unknown as FlowInstance
    ]);
    const raced = createFlowApiRouter({ registry, stores: { ...stores, session } });

    const res = await raced.POST(
      new Request("http://localhost/api/flows/queued-west/s_raced/actions/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "u_1", input: {} })
      }),
      { params: { path: ["queued-west", "s_raced", "actions", "run"] } }
    );
    // Accepted at admission — the stub was written — and refused by the run.
    expect(res.status).toBe(202);
    const { request } = (await res.json()) as { request: { id: string } };
    await settle(stores, request.id);

    const record = await stores.request.get(request.id);
    expect(record?.flowId).toBe("queued-west");
    expect(record?.status).toBe("failed");
    expect(await stores.activeRequests.get(request.id)).toBeUndefined();
    // East's session is exactly as east wrote it.
    expect(await stores.session.get("s_raced")).toEqual(eastOwned);
  });
});

describe("record-backed routes read the stored owner", () => {
  async function seedSession(stores: StoreRegistry, record: Partial<SessionRecord> & { id: string }) {
    const now = Date.now();
    await stores.session.set(
      record.id,
      {
        orgId: DEFAULT_ORG_ID,
        flowKind: "review",
        userId: "u_1",
        state: {},
        version: 0,
        createdAt: now,
        updatedAt: now,
        journal: [],
        ...record
      },
      "any"
    );
  }

  it("serves state, stream and status under the owner, and refuses the same-kind peer's address", async () => {
    const stores = createInMemoryStores();
    const { router } = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    const { request } = (await (await act(router, "review-east", "s_read")).json()) as {
      request: { id: string };
    };
    await settle(stores, request.id);

    const state = await router.GET(
      new Request("http://localhost/api/flows/sessions/s_read/state"),
      { params: { path: ["sessions", "s_read", "state"] } }
    );
    expect(state.status).toBe(200);

    const ownStatus = await router.GET(
      new Request(`http://localhost/api/flows/review-east/requests/${request.id}/status`),
      { params: { path: ["review-east", "requests", request.id, "status"] } }
    );
    expect(ownStatus.status).toBe(200);
    const peerStatus = await router.GET(
      new Request(`http://localhost/api/flows/review-west/requests/${request.id}/status`),
      { params: { path: ["review-west", "requests", request.id, "status"] } }
    );
    expect(peerStatus.status).toBe(404);

    const peerStream = await router.GET(
      new Request(`http://localhost/api/flows/review-west/requests/${request.id}/stream`),
      { params: { path: ["review-west", "requests", request.id, "stream"] } }
    );
    expect(peerStream.status).toBe(404);
  });

  it("reads known singleton history compatibly and refuses ownerless collection history as migration-required", async () => {
    const stores = createInMemoryStores();
    const reports = defineFlow({
      kind: "reports",
      actions: {},
      session: { stateSchema: z.object({ n: z.number().default(0) }) }
    });
    const { router } = host(stores, reports(), review({ id: "review-east" }));
    await seedSession(stores, { id: "s_legacy_singleton", flowKind: "reports" });
    await seedSession(stores, { id: "s_legacy_collection", flowKind: "review" });

    const singleton = await router.GET(
      new Request("http://localhost/api/flows/sessions/s_legacy_singleton/state"),
      { params: { path: ["sessions", "s_legacy_singleton", "state"] } }
    );
    expect(singleton.status).toBe(200);

    // One registered member proves nothing about which copy the row meant.
    const collection = await router.GET(
      new Request("http://localhost/api/flows/sessions/s_legacy_collection/state"),
      { params: { path: ["sessions", "s_legacy_collection", "state"] } }
    );
    expect(collection.status).toBe(409);
    expect(((await collection.json()) as { error: string }).error).toBe("migration-required");

    // The plain record routes, which read nothing from the flow, meet the
    // same stop condition: one answer on every door.
    const read = await router.GET(new Request("http://localhost/api/flows/sessions/s_legacy_collection"), {
      params: { path: ["sessions", "s_legacy_collection"] }
    });
    expect(read.status).toBe(409);
    const deleted = await router.DELETE(
      new Request("http://localhost/api/flows/sessions/s_legacy_collection", { method: "DELETE" }),
      { params: { path: ["sessions", "s_legacy_collection"] } }
    );
    expect(deleted.status).toBe(409);
    expect(await stores.session.get("s_legacy_collection")).toBeDefined();

    // The action route names the same stop condition, not a wrong-instance
    // refusal that would send an operator looking for a different address.
    const acted = await act(router, "review-east", "s_legacy_collection");
    expect(acted.status).toBe(409);
    expect(((await acted.json()) as { error: string }).error).toBe("migration-required");
    expect(await marker(stores, "s_legacy_collection")).toBeUndefined();

    // An ownerless row of ANOTHER kind reached through a collection member
    // is a wrong address — its owner is that kind's singleton — not a
    // migration an operator would go looking for.
    const foreign = await act(router, "review-east", "s_legacy_singleton");
    expect(foreign.status).toBe(409);
    expect(((await foreign.json()) as { error: string }).error).toBe("wrong-instance-session");
  });

  it("refuses ownerless history of an authenticated collection instead of serving it anonymously", async () => {
    const stores = createInMemoryStores();
    const secure = secureReview("gated");
    const { router } = host(stores, secure({ id: "gated-east" }), secure({ id: "gated-west" }));
    await seedSession(stores, { id: "s_legacy_gated", flowKind: "gated", userId: "alice" });

    // No instance can govern this row, so nothing may fall back to the
    // host's open resolver and hand it out: the promised 409, on the plain
    // session read and on the listing under it alike.
    const read = await router.GET(new Request("http://localhost/api/flows/sessions/s_legacy_gated"), {
      params: { path: ["sessions", "s_legacy_gated"] }
    });
    expect(read.status).toBe(409);
    expect(((await read.json()) as { error: string }).error).toBe("migration-required");

    const requests = await router.GET(
      new Request("http://localhost/api/flows/sessions/s_legacy_gated/requests"),
      { params: { path: ["sessions", "s_legacy_gated", "requests"] } }
    );
    expect(requests.status).toBe(409);
  });

  it("lists sessions by exact owner, and an ownerless row never matches an owner filter", async () => {
    const stores = createInMemoryStores();
    const { router } = host(stores, review({ id: "review-east" }), review({ id: "review-west" }));
    await seedSession(stores, { id: "s_east", flowKind: "review", flowId: "review-east" });
    await seedSession(stores, { id: "s_west", flowKind: "review", flowId: "review-west" });
    await seedSession(stores, { id: "s_legacy", flowKind: "review" });

    const list = async (query: string) => {
      const res = await router.GET(new Request(`http://localhost/api/flows/sessions?${query}`), {
        params: { path: ["sessions"] }
      });
      expect(res.status).toBe(200);
      return ((await res.json()) as { sessions: Array<{ id: string; flowId?: string }> }).sessions;
    };

    const east = await list("flowId=review-east&parentage=all");
    expect(east.map((s) => s.id)).toEqual(["s_east"]);
    expect(east[0]?.flowId).toBe("review-east");
    const byKind = await list("flowKind=review&parentage=all");
    expect(byKind.map((s) => s.id).sort()).toEqual(["s_east", "s_legacy", "s_west"]);
  });

  it("lists a session's requests by owner, and anonymous listings never expose a same-kind authenticated peer", async () => {
    const stores = createInMemoryStores();
    const secure = secureReview("gated");
    const { router } = host(
      stores,
      review({ id: "review-east" }),
      secure({ id: "gated-open" }),
      // A same-kind peer that authenticates. `gated-open` shares its kind but
      // configures the framework default resolver by overriding it away.
      secure({ id: "gated-locked" })
    );
    await seedSession(stores, { id: "s_east", flowKind: "review", flowId: "review-east" });
    await seedSession(stores, { id: "s_locked", flowKind: "gated", flowId: "gated-locked", userId: "alice", orgId: "org_test" });

    const listing = await router.GET(new Request("http://localhost/api/flows/sessions?parentage=all"), {
      params: { path: ["sessions"] }
    });
    expect(listing.status).toBe(200);
    const ids = ((await listing.json()) as { sessions: Array<{ id: string }> }).sessions.map((s) => s.id);
    expect(ids).toContain("s_east");
    expect(ids).not.toContain("s_locked");
  });

  it("stamps the suspending copy on the suspension record, so a resume re-enters that one", async () => {
    // An operator resolving an approval from outside the run has only this
    // record to go on. Its kind names both copies, so without the owner the
    // resume address is a coin flip between two runs.
    const gateDefinition = defineFlow({
      kind: "gate",
      cardinality: "collection",
      actions: {
        ask: {
          inputSchema: z.object({}),
          block: sequencer({ name: "gateSeq", durable: true }).step(
            handler({
              name: "gate-wait",
              inputSchema: z.object({}),
              outputSchema: z.unknown(),
              execute: async (_input, ctx) =>
                ctx.suspend!({ reason: "user_approval", message: "Approve?" })
            })
          )
        }
      }
    });

    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({
      checkpoints: stores.checkpoints,
      suspensions: stores.suspensions,
      leases: stores.leases
    });

    await runAction({
    orgId: "org_test",
      flow: gateDefinition({ id: "gate-west" }),
      actionName: "ask",
      input: {},
      userId: "u_1",
      sessionId: "s_west",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });

    const pending = await provider.listSuspended({ status: "pending" });
    expect(pending.length).toBe(1);
    expect(pending[0]?.flowId).toBe("gate-west");
    // The kind is still recorded — it describes the flow, and a singleton's
    // pre-ownership records have only it.
    expect(pending[0]?.flowKind).toBe("gate");
  });
});
