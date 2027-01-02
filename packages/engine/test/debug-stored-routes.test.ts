/**
 * The debug reads with no session: every user and org resource stored for the
 * caller, through the real router. They must span flows a session read can't,
 * and hold the same fences: the gate, `secret` fields, another user's rows,
 * another org's cells. Each test that expects an absence also expects a
 * neighbour that does arrive, so an empty answer can't pass.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, defineResource, defineResourceCollection, handler } from "@flow-state-dev/core";
import { ownerSegment } from "@flow-state-dev/core/types";
import type { DebugCollectionResource, DebugStoredRecordsResponse, DebugStoredResourcesResponse } from "@flow-state-dev/contracts/types/debug-resources";
import { createFlowApiRouter, createFlowRegistry } from "../src";
import { createInMemoryStores } from "../src/host";

const SENTINEL = "sk-sentinel-0451";
const any = z.object({ text: z.string().default("") });

const notes = defineResourceCollection({ pattern: "notes/**", scope: "user", flowIsolation: false, stateSchema: any });
const team = defineResource({ ref: "team", scope: "org", flowIsolation: false, stateSchema: any });
const own = defineResource({ ref: "own", scope: "user", flowIsolation: true, stateSchema: any });
const keys = defineResourceCollection({
  pattern: "keys/*", scope: "org", flowIsolation: false,
  stateSchema: z.object({ value: z.string(), setAt: z.string() }), secret: ["value"]
});
const mine = defineResourceCollection({
  pattern: "mine/[user]/[id]", scope: "org", flowIsolation: false, stateSchema: any, ownerPrivate: { param: "user" }
});

const vault = defineResourceCollection({ pattern: "vault/*", scope: "org", flowIsolation: false, stateSchema: any });
const diary = defineResource({ ref: "diary", scope: "org", flowIsolation: false, stateSchema: any });

const flow = (kind: string, resources: Record<string, unknown>, more: object = {}) =>
  defineFlow({
    kind,
    ...more,
    actions: { run: { inputSchema: z.string(), block: handler({ name: `${kind}-noop`, resources: resources as never, execute: () => "ok" }) } }
  })();

const ANN = "ann:~org:acme";

async function setup(options: { flows?: ReturnType<typeof flow>[]; enabled?: boolean; as?: { userId: string; orgId: string }; stores?: (stores: ReturnType<typeof createInMemoryStores>) => void } = {}) {
  const stores = createInMemoryStores();
  const registry = createFlowRegistry();
  registry.register(flow("alpha", { notes, own, keys }));
  registry.register(flow("beta", { jottings: notes, team, own, mine }));
  // Two flows that refuse Ann: one by its own sign-in, one pinned to Bob.
  registry.register(flow("refuses", { vault }, { authentication: { resolvePrincipal: () => null } }));
  registry.register(flow("bobs", { diary }), { pin: { orgId: "acme", userId: "bob" } });
  for (const one of options.flows ?? []) registry.register(one);
  const put = (scope: "user" | "org", cell: string, key: string, state: Record<string, string>) =>
    stores.resourceState.set(scope, cell, key, state, "any");
  await put("user", ANN, "notes/a", { text: "Ann's" });
  await put("user", ANN, "notes/Deep/b", { text: "b" });
  await stores.content.set("user", ANN, "notes/a", "# Body");
  await stores.content.set("user", ANN, "notes/words-only", "just text");
  await put("user", `${ANN}:beta`, "own", { text: "beta's copy" });
  await put("user", "bob:~org:acme", "notes/bob", { text: "BOB-ROW" });
  await put("user", "ann:~org:other", "notes/elsewhere", { text: "OTHER-ORG" });
  await put("org", "acme", "team", { text: "shared" });
  await put("org", "acme", "keys/linear", { value: SENTINEL, setAt: "today" });
  await put("org", "acme", `mine/${ownerSegment("ann")}/1`, { text: "ann private" });
  await put("org", "acme", `mine/${ownerSegment("bob")}/1`, { text: "BOB-ROW" });
  await put("org", "acme", "vault/linear", { text: "vault" });
  await put("org", "acme", "diary", { text: "diary" });
  await put("org", "other", "team", { text: "other's team" });
  await put("org", "acme", "old-plugin/x", { apiKey: SENTINEL });
  await put("org", "acme", `old-private/${ownerSegment("bob")}/x`, { text: "BOB-ROW" });
  options.stores?.(stores);
  const router = createFlowApiRouter({
    registry, stores,
    resolvePrincipal: () => options.as ?? { userId: "ann", orgId: "acme" },
    debugEndpointsEnabled: options.enabled ?? true,
    debugAllowAnonymousLocal: true
  });
  return async (path: string) => {
    const url = new URL(`http://localhost/api/flows/debug/resources${path}`);
    const segments = url.pathname.slice("/api/flows/".length).split("/").map(decodeURIComponent);
    const response = await router.GET(new Request(url), { params: { path: segments } });
    return { status: response.status, text: await response.text() };
  };
}

describe("GET /debug/resources", () => {
  it("lists what every flow declares, a shared resource once with all its flows", async () => {
    const body: DebugStoredResourcesResponse = JSON.parse((await (await setup())("")).text);
    const at = (key: string) => body.resources.filter((one) => one.key === key);

    expect(at("notes/**")).toMatchObject([
      { flow: "alpha", ref: "notes", scope: "user", declaredBy: ["alpha", "beta"], isolated: false, isCollection: true, recordCount: 3 }
    ]);
    expect(at("team")).toMatchObject([{ flow: "beta", scope: "org", recordCount: 1, isCollection: false }]);
    // Each flow's own copy is its own entry: only beta has written one.
    expect(at("own").map((one) => [one.flow, one.recordCount, one.isolated])).toEqual([["alpha", 0, true], ["beta", 1, true]]);
  });

  it("says which are visible to users: the marked ones, and only where every flow marks it", async () => {
    const at = { scope: "org", flowIsolation: false, stateSchema: any } as const;
    const marked = defineResourceCollection({ ...at, pattern: "marked/*", userVisible: true });
    const get = await setup({
      flows: [
        flow("gamma", { marked, plan: defineResource({ ...at, ref: "plan", userVisible: true }), split: defineResource({ ...at, ref: "split", userVisible: true }), turned: defineResource({ ...at, ref: "turned" }) }),
        flow("delta", { marked, split: defineResource({ ...at, ref: "split" }), turned: defineResource({ ...at, ref: "turned", userVisible: true }) })
      ]
    });
    const body: DebugStoredResourcesResponse = JSON.parse((await get("")).text);
    const visible = (key: string) => body.resources.filter((one) => one.key === key).map((one) => one.userVisible);

    expect(visible("marked/*")).toEqual([true]);
    expect(visible("plan")).toEqual([true]);
    // Whichever of the two flows is read first.
    expect(visible("split")).toEqual([false]);
    expect(visible("turned")).toEqual([false]);
    expect(visible("team")).toEqual([false]);
  });

  it("names records nothing declares, with no value, and says which fields are secret", async () => {
    const { text } = await (await setup())("");
    const body: DebugStoredResourcesResponse = JSON.parse(text);

    expect(body.undeclared).toEqual([{ scope: "org", storageKey: "old-plugin/x", bytes: expect.any(Number) }]);
    expect(body.undeclaredCount).toBe(1);
    expect(body.resources.find((one) => one.key === "keys/*")).toMatchObject({ secret: ["value"], recordCount: 1 });
    expect(text).not.toContain(SENTINEL);
  });

  it("counts only the caller's own rows of an owner-private collection, and names no one else", async () => {
    const { text } = await (await setup())("");
    expect(JSON.parse(text).resources.find((one: { key: string }) => one.key.startsWith("mine/")).recordCount).toBe(1);
    expect(text).not.toContain(ownerSegment("bob"));
  });

  // Nothing running declares a leftover. A flow that refuses the caller is running: its records aren't leftovers.
  it("names no record of a flow that refuses the caller, by its sign-in or by its pin", async () => {
    const ann = await setup();
    for (const hidden of ["vault", "diary"]) expect((await ann("")).text).not.toContain(hidden);
    expect((await ann("/refuses/vault/items")).status).toBe(404);
    expect((await ann("/bobs/diary/items")).status).toBe(404);

    const bob: DebugStoredResourcesResponse = JSON.parse((await (await setup({ as: { userId: "bob", orgId: "acme" } }))("")).text);
    expect(bob.resources.find((one) => one.key === "diary")).toMatchObject({ flow: "bobs", recordCount: 1 });
  });

  it("is closed when the debug endpoints are off", async () => {
    const get = await setup({ enabled: false });
    for (const path of ["", "/alpha/notes/items", "/alpha/notes/record?key=notes/a", "/alpha/notes/content?key=notes/a"]) {
      expect((await get(path)).status).toBe(403);
    }
  });
});

describe("GET /debug/resources/:flow/:ref/items", () => {
  const items = (text: string) => (JSON.parse(text) as DebugStoredRecordsResponse).items;

  it("lists the caller's records, one held only as text included", async () => {
    const found = items((await (await setup())("/alpha/notes/items")).text);
    const state = (text: string) => JSON.stringify({ text }).length;
    expect(found).toEqual([
      { topic: "Deep/b", storageKey: "notes/Deep/b", bytes: state("b") },
      { topic: "a", storageKey: "notes/a", bytes: state("Ann's") + "# Body".length },
      { topic: "words-only", storageKey: "notes/words-only", bytes: "just text".length }
    ]);
  });

  // Rounded down, 0.5 was a page of no records with a cursor that never moves.
  it("refuses a limit below one", async () => {
    const get = await setup();
    for (const limit of ["0.5", "0", "-1", "x"]) expect((await get(`/alpha/notes/items?limit=${limit}`)).status).toBe(400);
    expect((await get("/alpha/notes/items?limit=1")).status).toBe(200);
  });

  it("leaves out other users' rows, and follows who is asking and not a userId in the address", async () => {
    const names = async (as: { userId: string; orgId: string }, path: string) =>
      items((await (await setup({ as }))(path)).text).map((one) => one.storageKey);
    const [ann, bob, away] = [["ann", "acme"], ["bob", "acme"], ["ann", "other"]].map(([userId, orgId]) => ({ userId: userId!, orgId: orgId! }));
    expect(await names(ann!, "/beta/mine/items")).toEqual([`mine/${ownerSegment("ann")}/1`]);
    expect(await names(bob!, "/alpha/notes/items?userId=ann")).toEqual(["notes/bob"]);
    expect(await names(away!, "/alpha/notes/items")).toEqual(["notes/elsewhere"]);
    expect(await names(away!, "/beta/team/items")).toEqual(["team"]);
  });

  it("gives a single resource as one record, and none where nothing is stored", async () => {
    const get = await setup();
    expect(items((await get("/beta/own/items")).text).map((one) => one.storageKey)).toEqual(["own"]);
    expect(items((await get("/alpha/own/items")).text)).toEqual([]);
  });

  it("pages in key order and finds a name in any case", async () => {
    const get = await setup();
    const first = JSON.parse((await get("/alpha/notes/items?limit=2")).text) as DebugStoredRecordsResponse;
    const rest = JSON.parse((await get(`/alpha/notes/items?limit=2&cursor=${first.nextCursor}`)).text) as DebugStoredRecordsResponse;
    expect([...first.items, ...rest.items].map((one) => one.topic)).toEqual(["Deep/b", "a", "words-only"]);
    expect(rest.nextCursor).toBeNull();
    expect(items((await get("/alpha/notes/items?topic=dEEP")).text).map((one) => one.topic)).toEqual(["Deep/b"]);
  });

  it("answers an unknown flow or name as not found", async () => {
    const get = await setup();
    expect((await get("/nope/notes/items")).status).toBe(404);
    expect((await get("/alpha/nope/items")).status).toBe(404);
  });
});

describe("GET /debug/resources/:flow/:ref/record", () => {
  const record = async (get: Awaited<ReturnType<typeof setup>>, path: string) => {
    const { status, text } = await get(path);
    return status === 200 ? (JSON.parse(text) as DebugCollectionResource) : status;
  };

  it("gives one record's state, and its text by size", async () => {
    const get = await setup();
    expect(await record(get, "/alpha/notes/record?key=notes/a")).toMatchObject({ topic: "a", state: { text: "Ann's" }, hasContent: true, contentByteLength: 6 });
    expect(await record(get, "/alpha/notes/record?key=notes/words-only")).toMatchObject({ state: null, hasContent: true });
    expect(await record(get, "/beta/own/record?key=own")).toMatchObject({ state: { text: "beta's copy" }, hasContent: false });
  });

  it("leaves out secret fields", async () => {
    expect(await record(await setup(), "/alpha/keys/record?key=keys/linear")).toMatchObject({ state: { setAt: "today" } });
    expect((await (await setup())("/alpha/keys/record?key=keys/linear")).text).not.toContain(SENTINEL);
  });

  it("answers another user's record, another resource's and an unstored one all as not found", async () => {
    const get = await setup();
    expect(await record(get, `/beta/mine/record?key=mine/${ownerSegment("ann")}/1`)).toMatchObject({ state: { text: "ann private" } });
    for (const path of [`/beta/mine/record?key=mine/${ownerSegment("bob")}/1`, "/beta/team/record?key=notes/a", "/alpha/notes/record?key=notes/none", "/alpha/keys/record?key=old-plugin/x", "/refuses/vault/record?key=vault/linear"]) {
      expect(await record(get, path)).toBe(404);
    }
    const bob = await setup({ as: { userId: "bob", orgId: "acme" } });
    expect(await record(bob, "/alpha/notes/record?key=notes/a&userId=ann")).toBe(404);
  });
});

/** A value read only to be counted is what made the list take minutes on a well-used store. */
it("reads no value to list resources or records, on a store that can size them", async () => {
  const reads: string[] = [];
  const get = await setup({
    stores: (stores) => {
      for (const store of [stores.resourceState, stores.content] as const) {
        const { getByPrefix } = store;
        const read = getByPrefix.bind(store) as (...at: Parameters<typeof getByPrefix>) => Promise<Record<string, unknown>>;
        store.sizes = async (...at) => Object.fromEntries(Object.keys(await read(...at)).map((key) => [key, 7]));
        for (const verb of ["get", "getAll", "getByPrefix"] as const) store[verb] = (async () => { reads.push(verb); return {}; }) as never;
      }
    }
  });
  const list: DebugStoredResourcesResponse = JSON.parse((await get("")).text);
  expect(list.resources.find((one) => one.key === "notes/**")).toMatchObject({ recordCount: 3, bytes: 4 * 7 });
  expect((JSON.parse((await get("/alpha/notes/items")).text) as DebugStoredRecordsResponse).items).toHaveLength(3);
  expect(reads).toEqual([]);
});

describe("GET /debug/resources/:flow/:ref/content", () => {
  it("gives one record's text, and only a record of that resource the caller may see", async () => {
    const get = await setup();
    expect(await get("/alpha/notes/content?key=notes/a")).toEqual({ status: 200, text: "# Body" });
    expect((await get("/beta/team/content?key=notes/a")).status).toBe(404);
    expect((await get(`/beta/mine/content?key=mine/${ownerSegment("bob")}/1`)).status).toBe(404);
  });
});
