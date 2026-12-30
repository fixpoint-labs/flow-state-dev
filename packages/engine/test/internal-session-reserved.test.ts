/**
 * A transport dispatch reaches an internal session only from an internal
 * dispatch.
 *
 * An internal session's id is derived by server code from values a caller can
 * know, so its prefix is reserved: a second user who created the session
 * first would lock its owner out. The session-create and action routes refuse
 * the prefix outright, and the host, which every other transport dispatches
 * through, admits it from the `internal` source alone. That decision reads
 * the transport's `source`, which the adapter stamps, and nothing the caller
 * sends.
 */
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowApiRouter, createFlowRegistry, disposeFlowApiRouter } from "../src";
import { createInboundTransportHost, createInMemoryStores } from "../src/host";
import { INTERNAL_SESSION_PREFIX, isInternalSessionId } from "../src/execution/internal-session-id";
import { asServerResourceSend } from "../src/resources/default-write-flow";

/** A session some boot derived from its flow, org and user. */
const BOOT_SESSION = `${INTERNAL_SESSION_PREFIX}boot-73d12631df1e5aef`;

const noop = handler({ name: "noop", inputSchema: z.object({}).passthrough(), execute: () => ({}) });

const routers: ReturnType<typeof createFlowApiRouter>[] = [];
afterEach(async () => {
  await Promise.all(routers.splice(0).map((router) => disposeFlowApiRouter(router)));
});

function build() {
  const registry = createFlowRegistry();
  registry.register(
    defineFlow({ kind: "threads", actions: { noop: { block: noop } }, internal: { actions: { noop: { block: noop } } } } as never)() as never
  );
  const stores = createInMemoryStores();
  const host = createInboundTransportHost({ registry, stores, runtimeConfig: {} } as never);
  const router = createFlowApiRouter({ registry, stores, staleSweepIntervalMs: 0 });
  routers.push(router);
  return { host, stores, router };
}

const envelope = (source: string, sessionId: string, extra: Record<string, unknown> = {}) => ({
  source,
  flowKind: "threads",
  action: "noop",
  input: {},
  sessionId,
  principal: { userId: "mallory", orgId: "org-a" },
  ...extra
});

describe("a transport dispatch naming an internal session", () => {
  it("is refused from every caller-facing source, bare and tenant-namespaced, and leaves no row", async () => {
    const { host, stores } = build();
    for (const sessionId of [BOOT_SESSION, `t1:${BOOT_SESSION}`]) {
      for (const source of ["http", "mcp", "voice", "webhook", "scheduled", "task", "cli"]) {
        await expect(host.validateDispatch(envelope(source, sessionId) as never), source).rejects.toThrow(/internal session/);
        expect(() => host.dispatch(envelope(source, sessionId) as never), source).toThrow(/internal session/);
      }
    }
    expect(await stores.session.list({})).toEqual([]);
  });

  it("is not admitted by anything the caller sends: a body or metadata that says `internal` changes nothing", async () => {
    const { host } = build();
    const claimed = envelope("http", BOOT_SESSION, { input: { source: "internal" }, metadata: { source: "internal" } });
    expect(() => host.dispatch(claimed as never)).toThrow(/internal session/);
  });

  it("refuses the server's own resource send too", () => {
    const { host } = build();
    expect(() => host.dispatch(asServerResourceSend(envelope("http", BOOT_SESSION)) as never)).toThrow(/internal session/);
  });

  it("admits an internal-source dispatch", async () => {
    const { host } = build();
    await expect(host.validateDispatch(envelope("internal", BOOT_SESSION) as never)).resolves.toBeUndefined();
  });

  it("leaves every other session id alone", () => {
    // Only the prefix is reserved: an id that merely mentions it still runs.
    for (const id of ["internal", "fsd-internal", "my-fsd-internal.1", "sess_1"]) expect(isInternalSessionId(id), id).toBe(false);
  });
});

describe("a client naming an internal session on the routes", () => {
  const post = (router: ReturnType<typeof createFlowApiRouter>, path: string[], body: unknown, headers: Record<string, string> = {}) =>
    router.POST(
      new Request(`http://localhost/api/flows/${path.map(encodeURIComponent).join("/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body)
      }),
      { params: { path } }
    );

  it("is refused a create and a send, bare and tenant-namespaced, and leaves no row or request", async () => {
    const { router, stores } = build();
    for (const [sessionId, headers] of [
      [BOOT_SESSION, {}],
      [`t1:${BOOT_SESSION}`, {}],
      [BOOT_SESSION, { "x-tenant-id": "t1" }]
    ] as const) {
      const label = `${sessionId} ${JSON.stringify(headers)}`;
      const created = await post(router, ["threads", "sessions"], { userId: "mallory", sessionId }, headers);
      expect(created.status, label).toBe(400);
      expect(await created.json()).toMatchObject({ error: "reserved-session-id" });
      const byBody = await post(router, ["threads", "actions", "noop"], { userId: "mallory", sessionId, input: {} }, headers);
      expect(byBody.status, label).toBe(400);
      const byPath = await post(router, ["threads", sessionId, "actions", "noop"], { userId: "mallory", input: {} }, headers);
      expect(byPath.status, label).toBe(400);
    }
    expect(await stores.session.list({})).toEqual([]);
    expect(await stores.request.list({})).toEqual([]);
  });
});
