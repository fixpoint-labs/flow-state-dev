/**
 * Shared conformance suite for `findBy` on a resource collection, run through
 * `createFlowState` over a real store registry.
 *
 * Every adapter must give the same answer: the rows with the value, in key
 * order, across partitions, including rows written before any lookup and rows
 * written around the engine. A store that keeps index entries
 * (`ResourceStateStore.indexes`, so `indexes: true` here) must also answer a
 * lookup on a built index without a prefix or whole-scope read of resource
 * state, and must still find a row a writer that does not declare the index
 * wrote after the build. A store without index verbs is served by a scan, and
 * those read-count cases do not apply to it.
 *
 * The cases read which rows come back and which store reads ran, never the
 * index table, so a store that kept entries but still scanned would fail.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, defineResource, defineResourceCollection, handler, ownerSegment } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState } from "../../flowstate/createFlowState";
import { runAction } from "../../execution/runAction";
import type { StoreRegistry } from "../types";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";

/** Options for {@link createFindByConformanceTests}. */
export type CreateFindByConformanceTestsOptions = {
  /** Display name surfaced in the `describe` block. */
  name: string;
  /** Build a fresh, empty store registry. Called once per case. */
  createStores: () => StoreRegistry | Promise<StoreRegistry>;
  /** Optional teardown for adapters with external resources. */
  cleanup?: (stores: StoreRegistry) => Promise<void> | void;
  /** `true` when the resource-state store implements the index verbs. */
  indexes: boolean;
};

const ORG = "acme";
const rowSchema = z.object({ id: z.string(), owner: z.string().default("") });
const fileInput = z.object({ rows: z.array(z.object({ key: z.string(), id: z.string() })) });
const findInput = z.object({ value: z.string() });
const pageInput = z.object({
  value: z.string(),
  limit: z.number(),
  order: z.enum(["asc", "desc"]),
  after: z.string().optional(),
});

/**
 * The collection under test, at `version` with index function `value`. Lazy,
 * as a ledger kept per partition is, so a request reads none of its rows
 * until something asks: the read counts below are `findBy`'s own.
 */
function ledger(version: number, value: (key: string, state: { id: string }) => string) {
  return defineResourceCollection({
    pattern: "work/**",
    scope: "org",
    flowIsolation: false,
    prefetchMode: "lazy",
    stateSchema: rowSchema,
    indexes: { byTaskId: { version, value } },
  });
}

function ledgerFlow(work: ReturnType<typeof ledger>) {
  const file = handler({
    name: "file",
    inputSchema: fileInput,
    outputSchema: z.object({}),
    resources: { work },
    execute: async (input, ctx) => {
      const ref = ctx.resources.work;
      for (const row of input.rows) await ref.upsert(row.key, { id: row.id });
      return {};
    },
  });
  const find = handler({
    name: "find",
    inputSchema: findInput,
    outputSchema: z.array(z.string()),
    resources: { work },
    execute: async (input, ctx) =>
      (await ctx.resources.work.findBy("byTaskId", input.value)).map((row) => row.path),
  });
  const page = handler({
    name: "page",
    inputSchema: pageInput,
    outputSchema: z.object({ rows: z.array(z.string()), next: z.string().optional() }),
    resources: { work },
    execute: async (input, ctx) => {
      const found = await ctx.resources.work.findPage("byTaskId", input.value, {
        limit: input.limit,
        order: input.order,
        ...(input.after !== undefined ? { after: input.after } : {}),
      });
      return { rows: found.entries.map((ref) => ref.path), ...(found.next !== undefined ? { next: found.next } : {}) };
    },
  });
  return defineFlow({
    kind: "find-by-ledger",
    actions: { file, find, page },
  })();
}

/** Count the prefix and whole-scope reads of resource state that reach the store. */
function countScans(stores: StoreRegistry): { scans: number } {
  const counter = { scans: 0 };
  const store = stores.resourceState;
  const getByPrefix = store.getByPrefix.bind(store);
  const getAll = store.getAll.bind(store);
  store.getByPrefix = async (...args) => {
    counter.scans++;
    return getByPrefix(...args);
  };
  store.getAll = async (...args) => {
    counter.scans++;
    return getAll(...args);
  };
  return counter;
}

/** Boot an app over `raw` and return its actions. */
async function boot(raw: StoreRegistry, flow: FlowInstance) {
  const state = createFlowState({
    flows: [flow] as never,
    stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(raw) } } },
  });
  const runtime = await state.getRuntime();
  const act = async (actionName: "file" | "find" | "page", input: unknown, userId = "alice") => {
    const result = await runAction({
      sessionId: oneOffSessionId(),
      flow,
      actionName,
      input,
      userId,
      orgId: ORG,
      stores: runtime.stores,
      runtimeConfig: runtime.runtimeConfig,
    } as never);
    if (result.error !== undefined) throw result.error;
    return result.output;
  };
  return {
    runtime,
    file: (rows: Array<{ key: string; id: string }>) => act("file", { rows }),
    find: async (value: string) => (await act("find", { value })) as string[],
    page: async (value: string, limit: number, order: "asc" | "desc", after?: string) =>
      (await act("page", { value, limit, order, ...(after !== undefined ? { after } : {}) })) as { rows: string[]; next?: string },
  };
}

/** Register the `findBy` conformance cases against a store registry. */
export function createFindByConformanceTests(options: CreateFindByConformanceTestsOptions): void {
  const { name, createStores, cleanup, indexes } = options;
  const withStores = async (body: (raw: StoreRegistry) => Promise<void>): Promise<void> => {
    const raw = await createStores();
    try {
      await body(raw);
    } finally {
      await cleanup?.(raw);
    }
  };
  const byId = ledger(1, (_key, state) => state.id);

  describe(`${name} (findBy conformance)`, () => {
    it("finds rows written before the first lookup, a duplicate id in two partitions included", async () => {
      await withStores(async (raw) => {
        // Around the engine, as a seed or an older release would leave them.
        await raw.resourceState.set("org", ORG, "work/p1/a", { id: "t1" }, "any");
        await raw.resourceState.set("org", ORG, "work/p2/a", { id: "t1" }, "any");
        await raw.resourceState.set("org", ORG, "work/p2/b", { id: "t2" }, "any");
        const app = await boot(raw, ledgerFlow(byId));
        expect(await app.find("t1")).toEqual(["work/p1/a", "work/p2/a"]);
        expect(await app.find("t2")).toEqual(["work/p2/b"]);
        expect(await app.find("missing")).toEqual([]);
      });
    });

    it("finds rows filed after the first lookup, and a changed value stops finding its row", async () => {
      await withStores(async (raw) => {
        const app = await boot(raw, ledgerFlow(byId));
        expect(await app.find("t1")).toEqual([]);
        await app.file([
          { key: "p1/x", id: "t1" },
          { key: "p3/y", id: "t1" },
          { key: "p3/z", id: "t2" },
        ]);
        expect(await app.find("t1")).toEqual(["work/p1/x", "work/p3/y"]);
        await app.file([{ key: "p1/x", id: "moved" }]);
        expect(await app.find("t1")).toEqual(["work/p3/y"]);
        expect(await app.find("moved")).toEqual(["work/p1/x"]);
      });
    });

    it("follows a writer that does not declare the index: its new rows are found, its changed rows are not", async () => {
      await withStores(async (raw) => {
        const app = await boot(raw, ledgerFlow(byId));
        expect(await app.find("t1")).toEqual([]);
        await app.file([{ key: "p1/x", id: "t1" }]);
        // The raw store is a process that registered no indexed flow: one row
        // it adds, one whose value it changes, leaving that row's old entry.
        await raw.resourceState.set("org", ORG, "work/p9/late", { id: "t1" }, "any");
        await raw.resourceState.set("org", ORG, "work/p1/x", { id: "moved" }, "any");
        expect(await app.find("t1")).toEqual(["work/p9/late"]);
        expect(await app.find("moved")).toEqual(["work/p1/x"]);
      });
    });

    it("reads a value's rows a page at a time, in either key order, to the end", async () => {
      await withStores(async (raw) => {
        await raw.resourceState.set("org", ORG, "work/p1/a", { id: "t1" }, "any");
        const app = await boot(raw, ledgerFlow(byId));
        await app.file([
          { key: "p1/c", id: "t1" },
          { key: "p1/b", id: "t1" },
          { key: "p1/e", id: "t1" },
          { key: "p1/d", id: "other" },
        ]);
        const walk = async (order: "asc" | "desc") => {
          const pages: string[][] = [];
          let after: string | undefined;
          do {
            const found = await app.page("t1", 2, order, after);
            pages.push(found.rows);
            after = found.next;
          } while (after !== undefined);
          return pages.filter((rows) => rows.length > 0);
        };
        expect(await walk("asc")).toEqual([["work/p1/a", "work/p1/b"], ["work/p1/c", "work/p1/e"]]);
        expect(await walk("desc")).toEqual([["work/p1/e", "work/p1/c"], ["work/p1/b", "work/p1/a"]]);
      });
    });

    it("rebuilds when the index's version changes, and answers by the new function", async () => {
      await withStores(async (raw) => {
        const v1 = await boot(raw, ledgerFlow(byId));
        await v1.file([{ key: "p1/x", id: "t1" }]);
        expect(await v1.find("t1")).toEqual(["work/p1/x"]);
        const v2 = await boot(raw, ledgerFlow(ledger(2, (key) => key.split("/")[1]!)));
        expect(await v2.find("p1")).toEqual(["work/p1/x"]);
        expect(await v2.find("t1")).toEqual([]);
      });
    });

    it("never returns another user's owner-private row", async () => {
      await withStores(async (raw) => {
        const notes = defineResourceCollection({
          pattern: "notes/[owner]/[id]",
          scope: "org",
          flowIsolation: false,
          ownerPrivate: { param: "owner" },
          // Lazy, so a hit is loaded by key: the path that must ask the fence first.
          prefetchMode: "lazy",
          stateSchema: z.object({ topic: z.string() }),
          indexes: { byTopic: (_key, state) => state.topic },
        });
        const find = handler({
          name: "find-notes",
          inputSchema: z.object({}),
          outputSchema: z.array(z.string()),
          resources: { notes },
          execute: async (_input, ctx) =>
            (await ctx.resources.notes.findBy("byTopic", "x")).map((row) => row.path),
        });
        const flow = defineFlow({ kind: "find-by-notes", actions: { find } })();
        const state = createFlowState({
          flows: [flow] as never,
          stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(raw) } } },
        });
        const runtime = await state.getRuntime();
        await runtime.stores.resourceState.set("org", ORG, `notes/${ownerSegment("alice")}/a`, { topic: "x" }, "any");
        await runtime.stores.resourceState.set("org", ORG, `notes/${ownerSegment("bob")}/b`, { topic: "x" }, "any");
        const as = async (userId: string) =>
          (await runAction({
              sessionId: oneOffSessionId(),
              flow,
              actionName: "find",
              input: {},
              userId,
              orgId: ORG,
              stores: runtime.stores,
              runtimeConfig: runtime.runtimeConfig,
            } as never))
            .output;
        expect(await as("alice")).toEqual([`notes/${ownerSegment("alice")}/a`]);
        expect(await as("bob")).toEqual([`notes/${ownerSegment("bob")}/b`]);
      });
    });

    it("pages another user's owner-private rows out of view: neither a page nor its cursor names one", async () => {
      await withStores(async (raw) => {
        const notes = defineResourceCollection({
          pattern: "notes/[owner]/[id]",
          scope: "org",
          flowIsolation: false,
          ownerPrivate: { param: "owner" },
          prefetchMode: "lazy",
          stateSchema: z.object({ topic: z.string() }),
          indexes: { byTopic: (_key, state) => state.topic },
        });
        const page = handler({
          name: "page-notes",
          inputSchema: z.object({ after: z.string().optional(), limit: z.number(), order: z.enum(["asc", "desc"]) }),
          outputSchema: z.object({ rows: z.array(z.string()), next: z.string().optional() }),
          resources: { notes },
          execute: async (input, ctx) => {
            const found = await ctx.resources.notes.findPage("byTopic", "x", {
              limit: input.limit,
              order: input.order,
              ...(input.after !== undefined ? { after: input.after } : {}),
            });
            return { rows: found.entries.map((ref) => ref.path), ...(found.next !== undefined ? { next: found.next } : {}) };
          },
        });
        const flow = defineFlow({ kind: "find-page-notes", actions: { page } })();
        const state = createFlowState({
          flows: [flow] as never,
          stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(raw) } } },
        });
        const runtime = await state.getRuntime();
        // Alice keeps one note, Bob three: whichever owner sorts first, and in either order, a page
        // of one or two ends on, or crosses into, the other's keys.
        const alice = `notes/${ownerSegment("alice")}`;
        const bob = `notes/${ownerSegment("bob")}`;
        await runtime.stores.resourceState.set("org", ORG, `${alice}/a`, { topic: "x" }, "any");
        for (const id of ["b1", "b2", "b3"]) await runtime.stores.resourceState.set("org", ORG, `${bob}/${id}`, { topic: "x" }, "any");
        const walk = async (userId: string, limit: number, order: "asc" | "desc") => {
          const pages: { rows: string[]; next?: string }[] = [];
          let after: string | undefined;
          do {
            const result = await runAction({
              sessionId: oneOffSessionId(),
              flow,
              actionName: "page",
              input: { limit, order, ...(after !== undefined ? { after } : {}) },
              userId,
              orgId: ORG,
              stores: runtime.stores,
              runtimeConfig: runtime.runtimeConfig,
            } as never);
            if (result.error !== undefined) throw result.error;
            const found = result.output as { rows: string[]; next?: string };
            pages.push(found);
            after = found.next;
          } while (after !== undefined && pages.length < 10);
          return pages;
        };
        const own = { alice: [`${alice}/a`], bob: [`${bob}/b1`, `${bob}/b2`, `${bob}/b3`] };
        for (const userId of ["alice", "bob"] as const) {
          for (const limit of [1, 2]) {
            for (const order of ["asc", "desc"] as const) {
              const pages = await walk(userId, limit, order);
              const expected = order === "asc" ? own[userId] : [...own[userId]].reverse();
              expect(pages.flatMap((found) => found.rows), `${userId} limit ${limit} ${order}`).toEqual(expected);
              // A cursor is a key: one naming the other's note tells this user it exists, and where.
              for (const found of pages) {
                if (found.next !== undefined) expect(own[userId], `${userId} limit ${limit} ${order}`).toContain(found.next);
              }
            }
          }
        }
      });
    });

    it("finds a row a narrower collection keeps in another cell, as list() shows it", async () => {
      await withStores(async (raw) => {
        // The broad collection is shared; the narrower one under it is
        // isolated to this flow, so its rows live in a different cell.
        const docs = defineResourceCollection({
          pattern: "docs/**",
          scope: "org",
          flowIsolation: false,
          stateSchema: rowSchema,
          indexes: { byTaskId: (_key, state) => state.id },
        });
        const drafts = defineResourceCollection({
          pattern: "docs/drafts/*",
          scope: "org",
          flowIsolation: true,
          stateSchema: rowSchema,
        });
        const file = handler({
          name: "file",
          inputSchema: fileInput,
          outputSchema: z.object({}),
          resources: { docs, drafts },
          execute: async (input, ctx) => {
            for (const row of input.rows) {
              const draft = row.key.startsWith("drafts/");
              const ref = draft ? ctx.resources.drafts : ctx.resources.docs;
              await ref.upsert(draft ? row.key.slice("drafts/".length) : row.key, { id: row.id });
            }
            return {};
          },
        });
        const find = handler({
          name: "find",
          inputSchema: findInput,
          outputSchema: z.array(z.string()),
          resources: { docs, drafts },
          execute: async (input, ctx) => {
            const ref = ctx.resources.docs;
            const listed = (await ref.list()).map((row) => row.path).filter((path) => path.endsWith("/x"));
            const found = (await ref.findBy("byTaskId", input.value)).map((row) => row.path);
            // findBy answers from the rows list() reads.
            expect(found.filter((path) => path.endsWith("/x"))).toEqual(listed);
            return found;
          },
        });
        const flow = defineFlow({
          kind: "find-by-cells",
          actions: { file, find },
        })();
        const app = await boot(raw, flow);
        await app.file([
          { key: "drafts/x", id: "t1" },
          { key: "public/x", id: "t1" },
        ]);
        expect(await app.find("t1")).toEqual(["docs/drafts/x", "docs/public/x"]);
      });
    });

    it("fills a page past keys another cell answers, when a narrower collection keeps them elsewhere", async () => {
      await withStores(async (raw) => {
        // The shared cell holds draft keys another flow filed there, sorting
        // ahead of this flow's public key. This flow keeps docs/drafts/* in
        // its own cell, so those keys are not its rows: a page of them must
        // not end the walk while a public match remains.
        const docs = defineResourceCollection({
          pattern: "docs/**",
          scope: "org",
          flowIsolation: false,
          stateSchema: rowSchema,
          indexes: { byTaskId: (_key, state) => state.id },
        });
        const drafts = defineResourceCollection({
          pattern: "docs/drafts/*",
          scope: "org",
          flowIsolation: true,
          stateSchema: rowSchema,
        });
        for (const key of ["a", "b", "c"]) await raw.resourceState.set("org", ORG, `docs/drafts/${key}`, { id: "t1" }, "any");
        const file = handler({
          name: "file",
          inputSchema: fileInput,
          outputSchema: z.object({}),
          resources: { docs, drafts },
          execute: async (input, ctx) => {
            for (const row of input.rows) await ctx.resources.docs.upsert(row.key, { id: row.id });
            return {};
          },
        });
        const page = handler({
          name: "page",
          inputSchema: pageInput,
          outputSchema: z.object({ rows: z.array(z.string()), next: z.string().optional() }),
          resources: { docs, drafts },
          execute: async (input, ctx) => {
            const found = await ctx.resources.docs.findPage("byTaskId", input.value, {
              limit: input.limit,
              order: input.order,
              ...(input.after !== undefined ? { after: input.after } : {}),
            });
            return { rows: found.entries.map((ref) => ref.path), ...(found.next !== undefined ? { next: found.next } : {}) };
          },
        });
        const app = await boot(raw, defineFlow({ kind: "find-by-cell-pages", actions: { file, page } })());
        await app.file([{ key: "public/x", id: "t1" }]);
        expect((await app.page("t1", 2, "asc")).rows).toEqual(["docs/public/x"]);
      });
    });

    it("finds a row a single resource under the collection keeps in another cell, as list() shows it", async () => {
      await withStores(async (raw) => {
        // The collection is shared; the single at `docs/special` is isolated
        // to this flow, and owns its key over the collection's prefix.
        const docs = defineResourceCollection({
          pattern: "docs/**",
          scope: "org",
          flowIsolation: false,
          stateSchema: rowSchema,
          indexes: { byId: (_key, state) => state.id },
        });
        const special = defineResource({
          scope: "org",
          ref: "docs/special",
          flowIsolation: true,
          stateSchema: z.object({ id: z.string().default(""), owner: z.string().default("") }),
        });
        const file = handler({
          name: "file",
          inputSchema: fileInput,
          outputSchema: z.object({}),
          resources: { docs, special },
          execute: async (input, ctx) => {
            for (const row of input.rows) {
              if (row.key === "special") await ctx.resources.special.setState({ id: row.id, owner: "" });
              else await ctx.resources.docs.upsert(row.key, { id: row.id });
            }
            return {};
          },
        });
        const find = handler({
          name: "find",
          inputSchema: findInput,
          outputSchema: z.array(z.string()),
          resources: { docs, special },
          execute: async (input, ctx) => {
            const ref = ctx.resources.docs;
            const listed = (await ref.list())
              .filter((row) => row.state.id === input.value)
              .map((row) => row.path)
              .sort();
            const found = (await ref.findBy("byId", input.value)).map((row) => row.path);
            // findBy answers from the rows list() reads.
            expect(found).toEqual(listed);
            return found;
          },
        });
        const flow = defineFlow({
          kind: "find-by-single-cell",
          actions: { file, find },
        })();
        const app = await boot(raw, flow);
        await app.file([{ key: "public", id: "x" }]);
        // The first lookup builds the index in both cells; the single's write
        // after it keeps the entries, so the next lookup reads the index and
        // scans no more than one after it, where nothing was written (the
        // scans left are list()'s own).
        expect(await app.find("x")).toEqual(["docs/public"]);
        await app.file([{ key: "special", id: "x" }]);
        const counter = countScans(raw);
        expect(await app.find("x")).toEqual(["docs/public", "docs/special"]);
        const afterWrite = counter.scans;
        expect(await app.find("x")).toEqual(["docs/public", "docs/special"]);
        if (indexes) expect(afterWrite).toBe(counter.scans - afterWrite);
      });
    });

    for (const sharedToLineage of [false, true]) {
      it(`runs only the session's own flow's indexes on its rows (${sharedToLineage ? "lineage-shared" : "session"} cells)`, async () => {
        await withStores(async (raw) => {
          // Two flows declare session `docs/*` with different schemas. A's
          // index reads `tags`, which B's rows do not have: B's session must
          // never run it, and A's lookups still answer from A's rows.
          const tagged = defineResourceCollection({
            pattern: "docs/*",
            scope: "session",
            sharedToLineage,
            stateSchema: z.object({ tags: z.array(z.string()) }),
            indexes: { byTag: (_key, state) => state.tags.map((tag: string) => tag.toLowerCase()) },
          });
          const titled = defineResourceCollection({
            pattern: "docs/*",
            scope: "session",
            sharedToLineage,
            stateSchema: z.object({ title: z.string() }),
          });
          const tagInput = z.object({ tag: z.string() });
          const taggedFlow = defineFlow({
            kind: "find-by-tagged",
            actions: {
              file: handler({
                  name: "file-tagged",
                  inputSchema: tagInput,
                  outputSchema: z.array(z.string()),
                  resources: { docs: tagged },
                  execute: async (input, ctx) => {
                    const ref = ctx.resources.docs;
                    await ref.upsert("a", { tags: [input.tag] });
                    return (await ref.findBy("byTag", input.tag.toLowerCase())).map((row) => row.path);
                  },
                }),
            },
          })();
          const titledFlow = defineFlow({
            kind: "find-by-titled",
            actions: {
              file: handler({
                  name: "file-titled",
                  inputSchema: tagInput,
                  outputSchema: z.array(z.string()),
                  resources: { docs: titled },
                  execute: async (input, ctx) => {
                    await ctx.resources.docs.upsert("a", { title: input.tag });
                    return [];
                  },
                }),
            },
          })();
          const state = createFlowState({
            flows: [taggedFlow, titledFlow] as never,
            stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(raw) } } },
          });
          const runtime = await state.getRuntime();
          const run = async (flow: FlowInstance) => {
            const result = await runAction({
              sessionId: oneOffSessionId(),
              flow,
              actionName: "file",
              input: { tag: "Red" },
              userId: "alice",
              orgId: ORG,
              stores: runtime.stores,
              runtimeConfig: runtime.runtimeConfig,
            } as never);
            if (result.error !== undefined) throw result.error;
            return result.output;
          };
          expect(await run(titledFlow)).toEqual([]);
          expect(await run(taggedFlow)).toEqual(["docs/a"]);
        });
      });
    }

    if (indexes) {
      it("answers a lookup on a built index without a prefix or whole-scope read of resource state", async () => {
        await withStores(async (raw) => {
          await raw.resourceState.set("org", ORG, "work/p1/a", { id: "t1" }, "any");
          const app = await boot(raw, ledgerFlow(byId));
          expect(await app.find("t1")).toEqual(["work/p1/a"]);
          await app.file([{ key: "p2/b", id: "t1" }]);
          const counter = countScans(raw);
          expect(await app.find("t1")).toEqual(["work/p1/a", "work/p2/b"]);
          expect(await app.find("t1")).toEqual(["work/p1/a", "work/p2/b"]);
          expect(counter.scans).toBe(0);
        });
      });

      it("reads only a page's own rows on a built index", async () => {
        await withStores(async (raw) => {
          const app = await boot(raw, ledgerFlow(byId));
          await app.file(Array.from({ length: 12 }, (_, i) => ({ key: `p1/${String(i).padStart(2, "0")}`, id: "t1" })));
          expect(await app.find("t1")).toHaveLength(12);
          const counter = countScans(raw);
          let rowReads = 0;
          const store = raw.resourceState;
          const get = store.get.bind(store);
          store.get = async (...args) => {
            rowReads++;
            return get(...args);
          };
          const first = await app.page("t1", 3, "desc");
          expect(first.rows).toEqual(["work/p1/11", "work/p1/10", "work/p1/09"]);
          expect(first.next).toBe("work/p1/09");
          expect(counter.scans).toBe(0);
          expect(rowReads).toBe(3);
        });
      });

      it("never returns a stale entry: a row that changed while the index was being built", async () => {
        await withStores(async (raw) => {
          await raw.resourceState.set("org", ORG, "work/p1/x", { id: "t1" }, "any");
          const app = await boot(raw, ledgerFlow(byId));
          // A declared write lands between the build's scan and its
          // completion, so the build adds the value the scan saw, which the
          // row no longer has. Entries are a superset by design.
          const store = raw.resourceState;
          const getByPrefix = store.getByPrefix.bind(store);
          store.getByPrefix = async (...args) => {
            const rows = await getByPrefix(...args);
            store.getByPrefix = getByPrefix;
            await app.runtime.stores.resourceState.set("org", ORG, "work/p1/x", { id: "moved" }, "any");
            return rows;
          };
          expect(await app.find("t1")).toEqual([]);
          expect(await app.find("t1")).toEqual([]);
          expect(await app.find("moved")).toEqual(["work/p1/x"]);
        });
      });

      it("a write that does not carry the index's entries costs one rebuild, then lookups read the index again", async () => {
        await withStores(async (raw) => {
          const app = await boot(raw, ledgerFlow(byId));
          expect(await app.find("t1")).toEqual([]);
          await raw.resourceState.set("org", ORG, "work/p9/late", { id: "t1" }, "any");
          const counter = countScans(raw);
          expect(await app.find("t1")).toEqual(["work/p9/late"]);
          expect(counter.scans).toBe(1);
          expect(await app.find("t1")).toEqual(["work/p9/late"]);
          expect(counter.scans).toBe(1);
        });
      });
    }
  });
}
