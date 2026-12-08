/**
 * The default inventory writer session is the boot's alone to create.
 *
 * Its id is a digest of the writer flow, the org and the user the boot runs
 * as, so anyone who knows the three can compute it. A session belongs to the
 * user who created it, and its row is keyed by the id and the tenant, not by
 * the flow. So a signed-in user of any flow on the same store who created it
 * first would hold it, and the owner's `openInventory` would be refused as a
 * stranger to its own session and write no roster.
 *
 * Every case goes through the real routes: the second user over the HTTP
 * router, the boot through an in-process `runAction` on the same stores.
 */
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, handler } from "@flow-state-dev/core";
import { createFlowApiRouter, createFlowRegistry, disposeFlowApiRouter, runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { inventoryWriterActions, openInventory, type InventoryWorker } from "../src/index";
import { inventoryWorkerWriterSession } from "../src/inventory/open-inventory";

const BOOT_USER = "u_boot";
const ORG_ID = DEFAULT_ORG_ID;
const WRITER_KIND = "inventory-writer";
/** Another app's flow on the same store: the second user's way in. */
const OTHER_APP = "other-app";

const ping = {
  block: handler({
    name: "ping",
    inputSchema: z.object({}),
    outputSchema: z.object({ ok: z.boolean() }),
    execute: async () => ({ ok: true })
  })
};

const WORKERS: InventoryWorker[] = [{ id: "eng.lead", kind: "agent", actions: {} }];

const routers: ReturnType<typeof createFlowApiRouter>[] = [];
afterEach(async () => {
  await Promise.all(routers.splice(0).map((router) => disposeFlowApiRouter(router)));
});

function build() {
  const writer = (defineFlow({
    kind: WRITER_KIND,
    actions: { ping },
    internal: { actions: { ...inventoryWriterActions() } }
  } as never) as any)();
  const otherApp = (defineFlow({ kind: OTHER_APP, actions: { ping } } as never) as any)();
  const registry = createFlowRegistry();
  registry.register(writer);
  registry.register(otherApp);
  const stores = createInMemoryStores();
  const router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
  routers.push(router);

  /** A signed-in caller's request, as the framework's default sign-in reads it: `userId` in the body. */
  const post = (path: string[], body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Response> =>
    router.POST(
      new Request(`http://localhost/api/flows/${path.map(encodeURIComponent).join("/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body)
      }),
      { params: { path } }
    );

  /** The owner's boot, with the action door the binder documents: in-process, rejecting on a failed run. */
  const open = (workerWriter: { flowKind: string; sessionId?: string } = { flowKind: WRITER_KIND }) =>
    openInventory(
      { workers: WORKERS },
      {
        userId: BOOT_USER,
        orgId: ORG_ID,
        workerWriter,
        run: async (request) => {
          const result: any = await runAction({
            flow: writer,
            actionName: request.action,
            input: request.input,
            userId: request.userId,
            orgId: request.orgId,
            sessionId: request.sessionId,
            source: request.source,
            stores,
            runtimeConfig: {}
          } as never);
          if (result?.error !== undefined) throw result.error instanceof Error ? result.error : new Error(String(result.error));
          return result;
        }
      }
    );

  const entries = async () => Object.keys(await stores.resourceState.getByPrefix("org", ORG_ID, "inventory/")).sort();
  const sessions = async () => (await stores.session.list({})).map((session) => session.id).sort();

  return { post, open, entries, sessions };
}

/** The boot's writer session: computable by anyone who knows its flow, org and user. */
const bootSession = () => inventoryWorkerWriterSession({ flowKind: WRITER_KIND, orgId: ORG_ID, userId: BOOT_USER });

describe("another user can't take the inventory writer session first", () => {
  it("refuses a second user's create of it on any flow, bare and tenant-namespaced, and the owner's boot still writes", async () => {
    const lab = build();
    const derived = await bootSession();

    for (const flow of [OTHER_APP, WRITER_KIND]) {
      for (const [sessionId, headers] of [
        [derived, {}],
        [`t1:${derived}`, {}],
        [derived, { "x-tenant-id": "t1" }]
      ] as const) {
        const created = await lab.post([flow, "sessions"], { userId: "u_mallory", sessionId }, headers);
        expect(created.status, `${flow} ${sessionId} ${JSON.stringify(headers)}`).toBe(400);
        expect(await created.json()).toMatchObject({ error: "reserved-session-id" });
      }
    }
    expect(await lab.sessions()).toEqual([]);

    const opened = await lab.open();

    expect(opened).toEqual({ workers: 1, problems: [] });
    expect(await lab.entries()).toEqual(["inventory/workers/eng.lead"]);
  });

  it("refuses a second user's action sent to it, by body and by path, and the owner's boot still writes", async () => {
    // The action route births the session a send names, so it is a second way to hold the id.
    const lab = build();
    const derived = await bootSession();

    for (const sessionId of [derived, `t1:${derived}`]) {
      const byBody = await lab.post([OTHER_APP, "actions", "ping"], { userId: "u_mallory", sessionId, input: {} });
      expect(byBody.status, `body ${sessionId}`).toBe(400);
      const byPath = await lab.post([OTHER_APP, sessionId, "actions", "ping"], { userId: "u_mallory", input: {} });
      expect(byPath.status, `path ${sessionId}`).toBe(400);
    }
    expect(await lab.sessions()).toEqual([]);

    expect(await lab.open()).toEqual({ workers: 1, problems: [] });
  });

  it("answers the same whether or not the session exists, so the answer says nothing about a boot", async () => {
    const lab = build();
    const derived = await bootSession();
    const attempt = async () => {
      const created = await lab.post([OTHER_APP, "sessions"], { userId: "u_mallory", sessionId: derived });
      const sent = await lab.post([OTHER_APP, "actions", "ping"], { userId: "u_mallory", sessionId: derived, input: {} });
      return JSON.stringify([created.status, await created.json(), sent.status, await sent.json()]);
    };

    const before = await attempt();
    expect((await lab.open()).problems).toEqual([]);
    expect(await lab.sessions()).toEqual([derived]);

    expect(await attempt()).toBe(before);
  });

  it("leaves a session the caller named itself to the caller", async () => {
    // `workerWriter.sessionId` is the app's own id: nothing reserves it, and the boot runs in it.
    const lab = build();

    const opened = await lab.open({ flowKind: WRITER_KIND, sessionId: "my-app-inventory" });

    expect(opened).toEqual({ workers: 1, problems: [] });
    expect(await lab.sessions()).toEqual(["my-app-inventory"]);
  });
});
