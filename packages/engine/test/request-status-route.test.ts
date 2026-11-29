import { describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID, defineFlow } from "@flow-state-dev/core";
import { createInMemoryStores } from "../src/stores";
import { createFlowRegistry } from "../src/registry/flow-registry";
import { handleGetRequestStatus } from "../src/routes/request-status-routes";
import { parseFlowRoute } from "../src/routes/parseFlowRoute";

/** The addressed instances the status route resolves the URL against. */
const registry = createFlowRegistry();
registry.register(defineFlow({ kind: "chat", actions: {} })());
registry.register(defineFlow({ kind: "other", actions: {} })());

describe("parseFlowRoute — request_status", () => {
  it("parses GET /api/flows/:flowKind/requests/:requestId/status", () => {
    const route = parseFlowRoute("GET", [
      "chat",
      "requests",
      "req_1",
      "status"
    ]);
    expect(route).toEqual({
      kind: "request_status",
      flowKind: "chat",
      requestId: "req_1"
    });
  });

  it("does not match POST", () => {
    const route = parseFlowRoute("POST", [
      "chat",
      "requests",
      "req_1",
      "status"
    ]);
    // POST /api/flows/:flowKind/requests/:requestId/abort uses the same
    // shape but a different terminal segment, so this should be not_found.
    expect(route.kind).toBe("not_found");
  });
});

describe("handleGetRequestStatus", () => {
  it("returns 404 when the request is unknown", async () => {
    const stores = createInMemoryStores();
    const response = await handleGetRequestStatus(
      new Request("http://test/api/flows/chat/requests/nope/status"),
      { kind: "request_status", flowKind: "chat", requestId: "nope" },
      { registry, stores }
    );
    expect(response.status).toBe(404);
  });

  it("returns 404 when the flowKind doesn't match", async () => {
    const stores = createInMemoryStores();
    const ts = Date.now();
    await stores.request.set(
      "req_1",
      {
        id: "req_1",
        flowKind: "chat",
        actionName: "run",
        userId: "u",
        orgId: DEFAULT_ORG_ID,
        source: "http",
        status: "in_progress",
        startedAtMs: ts,
        state: {},
        version: 0,
        createdAt: ts,
        updatedAt: ts
      },
      "any"
    );

    const response = await handleGetRequestStatus(
      new Request("http://test/api/flows/other/requests/req_1/status"),
      { kind: "request_status", flowKind: "other", requestId: "req_1" },
      { registry, stores }
    );
    expect(response.status).toBe(404);
  });

  it("projects the snapshot shape with lastHeartbeatAt when registered", async () => {
    const stores = createInMemoryStores();
    const startedAt = Date.now() - 5_000;
    const heartbeat = Date.now() - 1_000;

    await stores.request.set(
      "req_1",
      {
        id: "req_1",
        flowKind: "chat",
        actionName: "run",
        userId: "u",
        orgId: DEFAULT_ORG_ID,
        source: "http",
        status: "in_progress",
        startedAtMs: startedAt,
        state: {},
        version: 0,
        createdAt: startedAt,
        updatedAt: startedAt
      },
      "any"
    );

    await stores.activeRequests.register({
      requestId: "req_1",
      flowKind: "chat",
      actionName: "run",
      userId: "u",
      orgId: DEFAULT_ORG_ID,
      source: "http",
      startedAt,
      lastHeartbeatAt: heartbeat
    });

    const response = await handleGetRequestStatus(
      new Request("http://test/api/flows/chat/requests/req_1/status"),
      { kind: "request_status", flowKind: "chat", requestId: "req_1" },
      { registry, stores }
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.id).toBe("req_1");
    expect(body.status).toBe("in_progress");
    expect(body.startedAtMs).toBe(startedAt);
    expect(body.lastHeartbeatAt).toBe(heartbeat);
    expect(body.ageMs).toBeGreaterThanOrEqual(5_000);
    expect(body.completedAtMs).toBeUndefined();
  });

  it("omits lastHeartbeatAt when no registry entry exists", async () => {
    const stores = createInMemoryStores();
    const startedAt = Date.now() - 5_000;
    const completedAt = Date.now() - 100;

    await stores.request.set(
      "req_1",
      {
        id: "req_1",
        flowKind: "chat",
        actionName: "run",
        userId: "u",
        orgId: DEFAULT_ORG_ID,
        source: "http",
        status: "completed",
        startedAtMs: startedAt,
        completedAtMs: completedAt,
        state: {},
        version: 0,
        createdAt: startedAt,
        updatedAt: completedAt
      },
      "any"
    );

    const response = await handleGetRequestStatus(
      new Request("http://test/api/flows/chat/requests/req_1/status"),
      { kind: "request_status", flowKind: "chat", requestId: "req_1" },
      { registry, stores }
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("completed");
    expect(body.completedAtMs).toBe(completedAt);
    expect(body.lastHeartbeatAt).toBeUndefined();
  });

  it("reports when an aborted or failed run ended, from the field that run stamps", async () => {
    const stores = createInMemoryStores();
    const startedAt = Date.now() - 5_000;
    const base = {
      flowKind: "chat",
      actionName: "run",
      userId: "u",
      orgId: DEFAULT_ORG_ID,
      source: "http",
      startedAtMs: startedAt,
      state: {},
      version: 0,
      createdAt: startedAt,
      updatedAt: startedAt
    };
    await stores.request.set("req_aborted", { ...base, id: "req_aborted", status: "aborted", abortedAt: startedAt + 1_000 }, "any");
    await stores.request.set("req_failed", { ...base, id: "req_failed", status: "failed", failedAtMs: startedAt + 2_000 }, "any");
    await stores.request.set("req_live", { ...base, id: "req_live", status: "in_progress", abortedAt: startedAt + 3_000 }, "any");

    const read = async (requestId: string) =>
      (await (
        await handleGetRequestStatus(
          new Request(`http://test/api/flows/chat/requests/${requestId}/status`),
          { kind: "request_status", flowKind: "chat", requestId },
          { registry, stores }
        )
      ).json()) as { completedAtMs?: number };

    expect((await read("req_aborted")).completedAtMs).toBe(startedAt + 1_000);
    expect((await read("req_failed")).completedAtMs).toBe(startedAt + 2_000);
    // A run that is going again has not ended, whatever an earlier stop stamped.
    expect((await read("req_live")).completedAtMs).toBeUndefined();
  });
});
