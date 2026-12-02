import { afterEach, expect, it, vi } from "vitest";
import { defineFlow } from "@flow-state-dev/core";
import { createFlowApiRouter, disposeFlowApiRouter } from "../src/routes/createFlowApiRouter";
import { createFlowRegistry } from "../src/registry/flow-registry";
import { createInMemoryStores } from "../src/stores";
import { createNetworkAuthGuard, createOperatorCredentialGuard, networkAuthenticationError, operatorCredentialError } from "../src/routes/network-auth";
import { defaultBodyUserIdPrincipalResolver } from "../src/transports/auth/defaultBodyUserIdPrincipalResolver";
import type { FlowApiRouter } from "../src/routes/createFlowApiRouter";

const routers: FlowApiRouter[] = [];
afterEach(async () => {
  await Promise.all(routers.splice(0).map(router => disposeFlowApiRouter(router)));
  vi.restoreAllMocks();
});

function openRouter(): FlowApiRouter {
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "open", actions: {} })());
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores() });
  routers.push(router);
  return router;
}

it("checks the live registry of a raw router and names only unauthenticated kinds", async () => {
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "secure", actions: {}, authentication: {
    resolvePrincipal: () => ({ userId: "owner", orgId: "org_test" }),
  } })());
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores() });
  routers.push(router);
  expect(await networkAuthenticationError(router, "bind 0.0.0.0")).toBeUndefined();
  registry.register(defineFlow({ kind: "open", actions: {} })());
  const message = await networkAuthenticationError(router, "bind 0.0.0.0");
  expect(message).toContain('flow "open" has no authentication configured');
  expect(message).not.toContain('"secure"');
});

it("counts the router's host-level resolver, as the routes do", async () => {
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "hosted", actions: {} })());
  const router = createFlowApiRouter({
    registry,
    stores: createInMemoryStores(),
    resolvePrincipal: () => ({ userId: "visitor", orgId: "org_test" }),
  });
  routers.push(router);
  expect(await networkAuthenticationError(router, "serve")).toBeUndefined();
});

it("still refuses a flow that pins the default resolver over a host resolver", async () => {
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "pinned", actions: {}, authentication: {
    resolvePrincipal: defaultBodyUserIdPrincipalResolver,
  } })());
  const router = createFlowApiRouter({
    registry,
    stores: createInMemoryStores(),
    resolvePrincipal: () => ({ userId: "visitor", orgId: "org_test" }),
  });
  routers.push(router);
  expect(await networkAuthenticationError(router, "bind 0.0.0.0")).toContain('flow "pinned"');
});

it.each([undefined, "", "development", "production", "test"])(
  "refuses an unauthenticated router when NODE_ENV is %j",
  async (nodeEnv) => {
    const previous = process.env.NODE_ENV;
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const guard = createNetworkAuthGuard();
      const first = await guard(openRouter());
      const second = await guard(openRouter());
      for (const response of [first, second]) {
        expect(response?.status).toBe(500);
        expect(await response!.json()).toEqual({ error: "Internal server error" });
      }
      const diagnostics = log.mock.calls.filter(([message]) =>
        typeof message === "string" && message.includes('"open"'));
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.[0]).toContain("no authentication configured");
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  },
);

it("does not cache a pass, so a flow registered later is refused", async () => {
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "secure", actions: {}, authentication: {
    resolvePrincipal: () => ({ userId: "owner", orgId: "org_test" }),
  } })());
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores() });
  routers.push(router);
  const guard = createNetworkAuthGuard();
  expect(await guard(router)).toBeUndefined();
  registry.register(defineFlow({ kind: "late", actions: {} })());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const refused = await guard(router);
  expect(refused?.status).toBe(500);
  expect(await refused!.json()).toEqual({ error: "Internal server error" });
  expect(log.mock.calls[0]?.[0]).toContain('"late"');
});

it("serves when the operator opts out or every flow has a resolver", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await createNetworkAuthGuard(true)(openRouter())).toBeUndefined();
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "secure", actions: {}, authentication: {
    resolvePrincipal: () => ({ userId: "owner", orgId: "org_test" }),
  } })());
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores() });
  routers.push(router);
  expect(await createNetworkAuthGuard()(router)).toBeUndefined();
  expect(log).not.toHaveBeenCalled();
});

// An operator credential's link only means something when its resolver is the one every flow answers to.
it("names a flow that resolves its caller anywhere but the operator credential's resolver, read live", () => {
  const resolvePrincipal = () => ({ userId: "operator", orgId: "org_test" });
  const credential = { secret: "s", resolvePrincipal };
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "hosted", actions: {} })());
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores(), resolvePrincipal });
  routers.push(router);
  expect(operatorCredentialError(router, credential, "serve")).toBeUndefined();
  // Registered after start, with a resolver of its own: the next check names it.
  registry.register(defineFlow({ kind: "own", actions: {}, authentication: {
    resolvePrincipal: () => ({ userId: "anyone", orgId: "org_test" }),
  } })());
  const message = operatorCredentialError(router, credential, "serve");
  expect(message).toContain('flow "own"');
  expect(message).not.toContain('"hosted"');
  // A host resolver that isn't the credential's: every flow is named.
  const other = createFlowApiRouter({ registry, stores: createInMemoryStores(), resolvePrincipal: () => ({ userId: "x", orgId: "o" }) });
  routers.push(other);
  expect(operatorCredentialError(other, credential, "serve")).toContain('"hosted", "own"');
});

it("guards each request with the operator credential's check: a generic 500, the names logged once", async () => {
  const resolvePrincipal = () => ({ userId: "operator", orgId: "org_test" });
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "hosted", actions: {} })());
  const router = createFlowApiRouter({ registry, stores: createInMemoryStores(), resolvePrincipal });
  routers.push(router);
  const guard = createOperatorCredentialGuard({ secret: "s", resolvePrincipal });
  expect(await guard(router)).toBeUndefined();
  registry.register(defineFlow({ kind: "own", actions: {}, authentication: {
    resolvePrincipal: () => ({ userId: "anyone", orgId: "org_test" }),
  } })());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const refused of [await guard(router), await guard(router)]) {
    expect(refused?.status).toBe(500);
    expect(await refused!.json()).toEqual({ error: "Internal server error" });
  }
  expect(log).toHaveBeenCalledTimes(1);
  expect(log.mock.calls[0]?.[0]).toContain('flow "own"');
});
