/**
 * Host-level opt-in for public re-entry (FIX-999).
 *
 * Re-entry is an allow-list: `retry`, `continue` and `resume` admit `http`,
 * `mcp`, `chat` and `scheduled`, and refuse everything else with the same
 * not-found shape a missing request produces. That is the right default — a
 * deny-list admits every source nobody thought to name.
 *
 * But `InboundTransportAdapter.source` is an open string on purpose, so an
 * out-of-tree transport (the documented `echo` adapter, a vendor integration)
 * lands on a source the framework cannot know about, and its requests lose
 * retry, continue and resume with no way to get them back. The allow-list has
 * to be extensible by the deployment that owns the transport.
 *
 * Two things are pinned here, and the second is why the first is safe:
 *
 * - A host can name its own sources, and only those become re-enterable.
 * - The framework's deliberately-excluded sources are NOT openable. A
 *   deployment reading "add it to the allow-list" would reasonably try
 *   `webhook`, and `task` / `internal` are the dispatch seam's sources whose
 *   entire security argument is that they have no caller-facing entry at all.
 *   Re-opening any of them hands an HTTP caller `inputOverride` on a handler
 *   that was never caller-addressed, which is the vulnerability the allow-list
 *   closed.
 *
 * A stored request that names no source at all is refused with the rest, on
 * every store: nothing says which transport it came through.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowApiRouter, createFlowRegistry, disposeFlowApiRouter } from "../src";
import { createFilesystemStores, createInMemoryStores } from "../src/host";
import { isPublicReentryAllowed } from "../src/routes/public-reentry";
import { INTERNAL_SOURCE, TASK_SOURCE } from "../src/execution/transport-sources";
import type { RequestRecord, StoreRegistry } from "../src/stores/types";

/** The source an out-of-tree `InboundTransportAdapter` stamps on its requests. */
const CUSTOM_SOURCE = "echo";

function makeFlow() {
  return defineFlow({
    kind: "custom-transport",
    actions: {
      run: handler({
          name: "run",
          inputSchema: z.object({ value: z.string().optional() }),
          execute: () => undefined
        })
    }
  })({ id: "custom-transport" });
}

/** Seed a failed request that arrived on `source`, ready to be retried. */
async function seedFailedRequest(
  stores: StoreRegistry,
  requestId: string,
  source: string
): Promise<void> {
  const now = Date.now();
  await stores.request.set(
    requestId,
    {
    orgId: DEFAULT_ORG_ID,
      id: requestId,
      flowKind: "custom-transport",
      actionName: "run",
      sessionId: "sess_1",
      userId: "u_alice",
      source,
      status: "failed",
      startedAtMs: now,
      state: {},
      version: 0,
      createdAt: now,
      updatedAt: now
    },
    "any"
  );
}

async function reenter(
  router: ReturnType<typeof createFlowApiRouter>,
  requestId: string,
  verb: "retry" | "continue" | "resume"
): Promise<Response> {
  const session = verb === "resume" ? [] : ["sessions", "sess_1"];
  const path = ["custom-transport", ...session, "requests", requestId, verb];
  return router.POST(
    new Request(`http://localhost/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    }),
    { params: { path } }
  );
}

describe("isPublicReentryAllowed — host-declared sources", () => {
  it("admits a source the host declared", () => {
    expect(isPublicReentryAllowed(CUSTOM_SOURCE, [CUSTOM_SOURCE])).toBe(true);
  });

  it("still refuses it when the host declared nothing — the default is unchanged", () => {
    expect(isPublicReentryAllowed(CUSTOM_SOURCE)).toBe(false);
    expect(isPublicReentryAllowed(CUSTOM_SOURCE, [])).toBe(false);
    expect(isPublicReentryAllowed(CUSTOM_SOURCE, ["other-transport"])).toBe(false);
  });

  it("keeps the built-ins admitted alongside the declared ones", () => {
    expect(isPublicReentryAllowed("http", [CUSTOM_SOURCE])).toBe(true);
    expect(isPublicReentryAllowed("mcp", [CUSTOM_SOURCE])).toBe(true);
  });

  it("refuses to re-open the framework's excluded sources, however they are declared", () => {
    // `webhook`'s handler is reachable only behind signature verification;
    // `task` and `internal` have no caller-facing entry by construction. None
    // is a deployment's own transport, so none is a deployment's to re-open.
    expect(isPublicReentryAllowed("webhook", ["webhook"])).toBe(false);
    expect(isPublicReentryAllowed(TASK_SOURCE, [TASK_SOURCE])).toBe(false);
    expect(isPublicReentryAllowed(INTERNAL_SOURCE, [INTERNAL_SOURCE])).toBe(false);
  });
});

describe("createFlowApiRouter — publicReentrySources", () => {
  it("lets a declared source be retried", async () => {
    const registry = createFlowRegistry();
    registry.register(makeFlow());
    const stores = createInMemoryStores();
    const router = createFlowApiRouter({
      registry,
      stores,
      publicReentrySources: [CUSTOM_SOURCE]
    });

    await seedFailedRequest(stores, "req_custom", CUSTOM_SOURCE);

    expect((await reenter(router, "req_custom", "retry")).status).toBe(202);
  });

  it("OTHER DIRECTION: the same request is refused when the host declares nothing", async () => {
    const registry = createFlowRegistry();
    registry.register(makeFlow());
    const stores = createInMemoryStores();
    const router = createFlowApiRouter({ registry, stores });

    await seedFailedRequest(stores, "req_custom", CUSTOM_SOURCE);

    expect((await reenter(router, "req_custom", "retry")).status).toBe(404);
  });

  it("refuses at construction when a host names an excluded source", () => {
    const registry = createFlowRegistry();
    registry.register(makeFlow());

    expect(() =>
      createFlowApiRouter({
        registry,
        stores: createInMemoryStores(),
        publicReentrySources: ["webhook", CUSTOM_SOURCE]
      })
    ).toThrow(/webhook/);
  });
});

describe("a stored request that names no source", () => {
  const STORES: Array<[string, () => Promise<StoreRegistry>]> = [
    ["memory", async () => createInMemoryStores()],
    [
      "filesystem",
      async () => {
        const rootDir = await mkdtemp(join(tmpdir(), "fsdev-no-source-"));
        onTestFinished(() => rm(rootDir, { recursive: true, force: true }));
        return createFilesystemStores({ rootDir });
      }
    ]
  ];

  it.each(
    STORES.flatMap(([store, open]) => (["retry", "continue", "resume"] as const).map((verb) => [store, verb, open] as const))
  )("is not found by the public routes: %s, %s", async (_store, verb, open) => {
    const registry = createFlowRegistry();
    registry.register(makeFlow());
    const stores = await open();
    const router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
    onTestFinished(() => disposeFlowApiRouter(router));
    await seedFailedRequest(stores, "req_old", "http");
    const { source: _source, ...unsourced } = (await stores.request.get("req_old"))!;
    await stores.request.set("req_old", { ...unsourced, status: "interrupted" } as RequestRecord, "any");

    const response = await reenter(router, "req_old", verb);

    expect(response.status).toBe(404);
    expect((await stores.request.list()).map((r) => [r.id, r.status])).toEqual([["req_old", "interrupted"]]);
  });
});
