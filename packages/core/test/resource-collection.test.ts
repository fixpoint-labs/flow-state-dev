import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineResourceCollection, isDefinedResourceCollection } from "../src/types/resource-collection";
import {
  normalizeResourcePath,
  resolveCollectionKey,
  matchesPattern,
  getPatternPrefix,
  extractPatternParams,
  isParameterizedPattern,
  isDeepWildcard,
  isSingleWildcard,
  ownerSegment,
} from "../src/types/collection-patterns";
import { defineResource } from "../src/types/resource";
import { handler, sequencer } from "../src";
import { extractDeclaredResources, mergeDeclaredResources } from "../src/blocks/internal/build-block";
import { createMockContext, runForTest } from "./helpers";
// ---------------------------------------------------------------------------
// defineResourceCollection()
// ---------------------------------------------------------------------------

describe("defineResourceCollection", () => {
  it("injects an edges field into the instance state schema when edges is declared", () => {
    const coll = defineResourceCollection({
      pattern: "graphs/*",
      scope: "user",
      stateSchema: z.object({ label: z.string().default("") }),
      edges: true,
    });

    // The framework injects `edges` so writes aren't silently stripped on
    // persist; parsing a bare instance yields an empty edge array.
    expect("edges" in (coll.stateSchema as unknown as z.ZodObject<z.ZodRawShape>).shape).toBe(true);
    const parsed = coll.stateSchema.parse({ label: "x" }) as unknown as { edges: unknown[] };
    expect(parsed.edges).toEqual([]);
  });

  it("leaves the instance state schema untouched when edges is not declared", () => {
    const coll = defineResourceCollection({
      pattern: "plain/*",
      scope: "user",
      stateSchema: z.object({ label: z.string().default("") }),
    });
    expect("edges" in (coll.stateSchema as unknown as z.ZodObject<z.ZodRawShape>).shape).toBe(false);
  });

  it("creates a collection with single-level wildcard pattern", () => {
    const coll = defineResourceCollection({
      pattern: "files/*",
      scope: "session",
      stateSchema: z.object({ language: z.string() }),
    });

    expect(coll.pattern).toBe("files/*");
    expect(coll.__brand).toBe("ResourceCollection");
  });

  it("creates a collection with deep wildcard pattern", () => {
    const coll = defineResourceCollection({
      pattern: "files/**",
      scope: "session",
      stateSchema: z.object({ language: z.string() }),
      maxInstances: 200,
      eviction: "lru",
    });

    expect(coll.pattern).toBe("files/**");
    expect(coll.maxInstances).toBe(200);
    expect(coll.eviction).toBe("lru");
  });

  it("creates a collection with parameterized pattern", () => {
    const coll = defineResourceCollection({
      pattern: "[topic]/observations",
      scope: "session",
      stateSchema: z.object({ entries: z.array(z.string()).default([]) }),
      maxInstances: 50,
    });

    expect(coll.pattern).toBe("[topic]/observations");
    expect(coll.maxInstances).toBe(50);
  });

  it("requires an explicit scope", () => {
    expect(() =>
      // @ts-expect-error: scope is required
      defineResourceCollection({
        pattern: "files/*",
        stateSchema: z.object({}),
      })
    ).toThrow("requires an explicit scope");
  });

  it("rejects flowIsolation:true on session-scoped collections", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        flowIsolation: true,
        stateSchema: z.object({}),
      })
    ).toThrow("flowIsolation:true on session-scoped");
  });

  it("rejects sharedToLineage:true outside session scope", () => {
    // FIX-1068: user/org scope already spans every session in a lineage, so the
    // flag there is a confused author rather than a stronger sharing rule.
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "user",
        sharedToLineage: true,
        stateSchema: z.object({}),
      })
    ).toThrow("sharedToLineage:true on user-scoped");
  });

  it("takes wakeEntry only on a session-scoped collection, naming an entry", () => {
    // A user or org collection is no one session's, so there is no session for a write
    // from another session to wake.
    expect(() =>
      defineResourceCollection({ pattern: "files/*", scope: "user", wakeEntry: "filesChanged", stateSchema: z.object({}) })
    ).toThrow("wakeEntry only on a session-scoped collection");
    expect(() =>
      defineResourceCollection({ pattern: "files/*", scope: "session", wakeEntry: "", stateSchema: z.object({}) })
    ).toThrow("wakeEntry only on a session-scoped collection");
    expect(
      defineResourceCollection({ pattern: "files/*", scope: "session", wakeEntry: "filesChanged", stateSchema: z.object({}) }).wakeEntry
    ).toBe("filesChanged");
  });

  it("a single resource takes the same wakeEntry option, on the same terms", () => {
    expect(() => defineResource({ scope: "user", wakeEntry: "prefsChanged", stateSchema: z.object({}) })).toThrow(
      "wakeEntry only on a session-scoped resource"
    );
    expect(() => defineResource({ scope: "session", wakeEntry: "", stateSchema: z.object({}) })).toThrow(
      "wakeEntry only on a session-scoped resource"
    );
    expect(defineResource({ scope: "session", wakeEntry: "prefsChanged", stateSchema: z.object({}) }).wakeEntry).toBe("prefsChanged");
  });

  it("allows sharedToLineage:true on session-scoped collections", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        sharedToLineage: true,
        stateSchema: z.object({}),
      })
    ).not.toThrow();
  });

  it("allows flowIsolation:true on user-scoped collections", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "user",
        flowIsolation: true,
        stateSchema: z.object({}),
      })
    ).not.toThrow();
  });

  it("throws on invalid pattern (empty)", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "",
        scope: "session",
        stateSchema: z.object({}),
      })
    ).toThrow("non-empty");
  });

  it("applies no package's key policy: any valid pattern defines, whatever it names", () => {
    // Which collections may reach an owner-private collection's rows is
    // decided when flows register and on every read, not when a collection
    // is defined. An app that never declares an owner-private collection
    // defines these like any other pattern.
    for (const pattern of [
      "workforce/roster/**",
      "workforce/**",
      "**",
      "workforce/roster/[owner]/notes",
      "workforce/roster/*/*",
      "workforce/roster/[owner]/[worker]",
    ]) {
      expect(() =>
        defineResourceCollection({
          pattern,
          scope: "org",
          stateSchema: z.object({}).passthrough(),
          client: { state: { read: true } },
        })
      ).not.toThrow();
    }
  });

  it("throws when ** is not the last segment", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/**/extra",
        scope: "session",
        stateSchema: z.object({}),
      })
    ).toThrow("last segment");
  });

  it("throws when maxInstances is < 1", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        maxInstances: 0,
      })
    ).toThrow("maxInstances must be >= 1");
  });

  it("throws when eviction is set without maxInstances", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        eviction: "lru",
      })
    ).toThrow("eviction requires maxInstances");
  });

  it("throws when stampOrgId is set but the schema would strip orgId", () => {
    const define = (stateSchema: z.ZodObject<z.ZodRawShape>) => () =>
      defineResourceCollection({ pattern: "rows/*", scope: "user", stateSchema, stampOrgId: true });
    expect(define(z.object({ label: z.string() }))).toThrow("requires the stateSchema to declare orgId");
    expect(define(z.object({ orgId: z.string().optional(), label: z.string() }))).not.toThrow();
  });

  it("preserves writable: false on the collection definition (FIX-1261)", () => {
    const coll = defineResourceCollection({
      pattern: "notes/*",
      scope: "session",
      stateSchema: z.object({ body: z.string() }),
      writable: false,
    });
    expect(coll.writable).toBe(false);
  });

  it("allows eviction: 'none' without maxInstances", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        eviction: "none",
      })
    ).not.toThrow();
  });

  it("accepts prefetchWindow when set to a non-negative integer", () => {
    const coll = defineResourceCollection({
      pattern: "files/*",
      scope: "session",
      stateSchema: z.object({}),
      prefetchWindow: 20,
    });
    expect(coll.prefetchWindow).toBe(20);
  });

  it("accepts prefetchWindow: 0 (explicit lazy)", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        prefetchWindow: 0,
      })
    ).not.toThrow();
  });

  it("rejects negative prefetchWindow", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        prefetchWindow: -1,
      })
    ).toThrow("prefetchWindow must be a non-negative integer");
  });

  it("rejects non-integer prefetchWindow", () => {
    expect(() =>
      defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        prefetchWindow: 1.5,
      })
    ).toThrow("prefetchWindow must be a non-negative integer");
  });

  it("warns (does not throw) when prefetchWindow exceeds 100", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const coll = defineResourceCollection({
        pattern: "files/*",
        scope: "session",
        stateSchema: z.object({}),
        prefetchWindow: 250,
      });
      expect(coll.prefetchWindow).toBe(250);
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toContain("prefetchWindow=250 is large");
    } finally {
      warn.mockRestore();
    }
  });

  it("accepts client.state.read on collection client config", () => {
    const coll = defineResourceCollection({
      pattern: "files/*",
      scope: "session",
      stateSchema: z.object({}),
      client: {
        content: { read: true },
        state: { read: true },
      },
    });
    expect(coll.client?.state?.read).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isDefinedResourceCollection
// ---------------------------------------------------------------------------

describe("isDefinedResourceCollection", () => {
  it("returns true for collection definitions", () => {
    const coll = defineResourceCollection({
      pattern: "files/*",
      scope: "session",
      stateSchema: z.object({}),
    });
    expect(isDefinedResourceCollection(coll)).toBe(true);
  });

  it("returns false for static resource definitions", () => {
    const res = defineResource({
      scope: "session",
      stateSchema: z.object({ value: z.string() }),
    });
    expect(isDefinedResourceCollection(res)).toBe(false);
  });

  it("returns false for primitives", () => {
    expect(isDefinedResourceCollection(null)).toBe(false);
    expect(isDefinedResourceCollection(undefined)).toBe(false);
    expect(isDefinedResourceCollection("string")).toBe(false);
    expect(isDefinedResourceCollection(42)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Pattern utilities
// ---------------------------------------------------------------------------

describe("extractPatternParams", () => {
  it("extracts param names from parameterized patterns", () => {
    expect(extractPatternParams("[topic]/observations")).toEqual(["topic"]);
    expect(extractPatternParams("[a]/[b]/data")).toEqual(["a", "b"]);
  });

  it("returns empty array for wildcard patterns", () => {
    expect(extractPatternParams("files/*")).toEqual([]);
    expect(extractPatternParams("files/**")).toEqual([]);
  });
});

describe("isParameterizedPattern", () => {
  it("identifies parameterized patterns", () => {
    expect(isParameterizedPattern("[topic]/observations")).toBe(true);
    expect(isParameterizedPattern("files/*")).toBe(false);
  });
});

describe("isDeepWildcard", () => {
  it("identifies deep wildcard patterns", () => {
    expect(isDeepWildcard("files/**")).toBe(true);
    expect(isDeepWildcard("files/*")).toBe(false);
  });
});

describe("isSingleWildcard", () => {
  it("identifies single-level wildcard patterns", () => {
    expect(isSingleWildcard("files/*")).toBe(true);
    expect(isSingleWildcard("files/**")).toBe(false);
  });
});

describe("getPatternPrefix", () => {
  it("extracts prefix from wildcard patterns", () => {
    expect(getPatternPrefix("files/*")).toBe("files");
    expect(getPatternPrefix("files/**")).toBe("files");
    expect(getPatternPrefix("a/b/*")).toBe("a/b");
  });

  it("returns empty string for parameterized patterns starting with param", () => {
    expect(getPatternPrefix("[topic]/observations")).toBe("");
  });

  it("extracts prefix before first param", () => {
    expect(getPatternPrefix("data/[topic]/observations")).toBe("data");
  });
});

// ---------------------------------------------------------------------------
// matchesPattern
// ---------------------------------------------------------------------------

describe("matchesPattern", () => {
  describe("single-level wildcard (*)", () => {
    const pattern = "files/*";

    it("matches single-segment paths", () => {
      expect(matchesPattern(pattern, "files/readme.md")).toBe(true);
      expect(matchesPattern(pattern, "files/utils.ts")).toBe(true);
    });

    it("does not match nested paths", () => {
      expect(matchesPattern(pattern, "files/src/utils.ts")).toBe(false);
    });

    it("does not match prefix alone", () => {
      expect(matchesPattern(pattern, "files")).toBe(false);
    });

    it("does not match empty segment", () => {
      expect(matchesPattern(pattern, "files/")).toBe(false);
    });
  });

  describe("deep wildcard (**)", () => {
    const pattern = "files/**";

    it("matches single-segment paths", () => {
      expect(matchesPattern(pattern, "files/readme.md")).toBe(true);
    });

    it("matches nested paths", () => {
      expect(matchesPattern(pattern, "files/src/utils.ts")).toBe(true);
      expect(matchesPattern(pattern, "files/src/deep/nested.ts")).toBe(true);
    });

    it("does not match prefix alone", () => {
      expect(matchesPattern(pattern, "files")).toBe(false);
    });
  });

  describe("parameterized patterns", () => {
    const pattern = "[topic]/observations";

    it("matches substituted paths", () => {
      expect(matchesPattern(pattern, "react/observations")).toBe(true);
      expect(matchesPattern(pattern, "rust/observations")).toBe(true);
    });

    it("does not match with extra segments", () => {
      expect(matchesPattern(pattern, "react/deep/observations")).toBe(false);
    });

    it("does not match if literal doesn't match", () => {
      expect(matchesPattern(pattern, "react/notes")).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// resolveCollectionKey
// ---------------------------------------------------------------------------

describe("resolveCollectionKey", () => {
  it("resolves string key for wildcard patterns", () => {
    expect(resolveCollectionKey("files/*", "readme.md")).toBe("files/readme.md");
    expect(resolveCollectionKey("files/**", "src/utils.ts")).toBe("files/src/utils.ts");
  });

  it("resolves object key for parameterized patterns", () => {
    expect(resolveCollectionKey("[topic]/observations", { topic: "react" }))
      .toBe("react/observations");
  });

  it("throws on missing parameter", () => {
    expect(() => resolveCollectionKey("[topic]/observations", {}))
      .toThrow('Missing parameter "topic"');
  });

  it("throws on object key for non-parameterized pattern", () => {
    expect(() => resolveCollectionKey("files/*", { key: "test" }))
      .toThrow("no parameters");
  });

  it("throws on string key for parameterized pattern", () => {
    expect(() => resolveCollectionKey("[topic]/observations", "react"))
      .toThrow("requires an object key");
  });
});

// ---------------------------------------------------------------------------
// normalizeResourcePath
// ---------------------------------------------------------------------------

describe("normalizeResourcePath", () => {
  it("normalizes backslashes to forward slashes", () => {
    expect(normalizeResourcePath("files\\src\\init.ts")).toBe("files/src/init.ts");
  });

  it("strips leading and trailing slashes", () => {
    expect(normalizeResourcePath("/files/src/")).toBe("files/src");
  });

  it("rejects path traversal", () => {
    expect(() => normalizeResourcePath("../../../etc/passwd")).toThrow("path traversal");
  });

  it("rejects null bytes", () => {
    expect(() => normalizeResourcePath("file\x00.ts")).toThrow("null bytes");
  });

  it("rejects control characters", () => {
    expect(() => normalizeResourcePath("file\x01.ts")).toThrow("null bytes or control");
  });

  it("rejects empty string", () => {
    expect(() => normalizeResourcePath("")).toThrow("non-empty");
  });

  it("allows spaces and unicode in filenames", () => {
    expect(normalizeResourcePath("docs/my guide.md")).toBe("docs/my guide.md");
    expect(normalizeResourcePath("docs/日本語.md")).toBe("docs/日本語.md");
  });

  it("collapses consecutive slashes", () => {
    expect(normalizeResourcePath("files//src///utils.ts")).toBe("files/src/utils.ts");
  });
});

// ---------------------------------------------------------------------------
// DeclaredResources integration
// ---------------------------------------------------------------------------

const fileSchema = z.object({ language: z.string() });
const filesCollection = defineResourceCollection({
  pattern: "files/**",
  scope: "session",
  stateSchema: fileSchema,
  maxInstances: 200,
});

const observationsResource = defineResource({
  scope: "session",
  stateSchema: z.object({
    entries: z.array(z.object({ text: z.string(), score: z.number() }))
  })
});

describe("DeclaredResources with collections", () => {
  it("extractDeclaredResources handles collection alongside static resource", () => {
    const result = extractDeclaredResources({
      resources: {
        observations: observationsResource,
        files: filesCollection,
      },
    });

    expect(result).toBeDefined();
    expect(result!.observations).toBe(observationsResource);
    expect(result!.files).toBe(filesCollection);
  });

  it("mergeDeclaredResources works with collections", () => {
    const target = { observations: observationsResource as any };
    const source = { files: filesCollection as any };
    const result = mergeDeclaredResources(target, source);

    expect(result).toEqual({
      observations: observationsResource,
      files: filesCollection,
    });
  });

  it("detects conflict when different collection refs share an accessor key", () => {
    const otherCollection = defineResourceCollection({
      pattern: "files/*",
      scope: "session",
      stateSchema: z.object({ name: z.string() }),
    });

    const target = { files: filesCollection as any };
    const source = { files: otherCollection as any };
    expect(() => mergeDeclaredResources(target, source)).toThrow("Resource conflict");
  });

  it("allows same collection reference across blocks (no conflict)", () => {
    const target = { files: filesCollection as any };
    const source = { files: filesCollection as any };
    expect(() => mergeDeclaredResources(target, source)).not.toThrow();
  });
});

describe("handler with collection resources", () => {
  it("surfaces declaredResources from a flat resources map with collection", () => {
    const block = handler({
      name: "with-coll-resources",
      inputSchema: z.string(),
      outputSchema: z.string(),
      resources: {
        files: filesCollection,
        observations: observationsResource,
      },
      execute: (input) => input,
    });

    expect(block.declaredResources).toEqual({
      files: filesCollection,
      observations: observationsResource,
    });
  });

  it("still executes normally with collection in declaredResources", async () => {
    const block = handler({
      name: "exec-with-coll",
      inputSchema: z.string(),
      outputSchema: z.string(),
      resources: { files: filesCollection },
      execute: (input) => `processed:${input}`,
    });

    const ctx = createMockContext();
    await expect(runForTest(block, "test", ctx)).resolves.toBe("processed:test");
  });
});

describe("sequencer with collection resources", () => {
  it("collects collection resources from child blocks", () => {
    const blockA = handler({
      name: "a",
      resources: { files: filesCollection },
      execute: (v) => v,
    });
    const blockB = handler({
      name: "b",
      resources: { observations: observationsResource },
      execute: (v) => v,
    });

    const seq = sequencer({ name: "coll-seq" }).step(blockA).step(blockB);
    expect(seq.declaredResources).toEqual({
      files: filesCollection,
      observations: observationsResource,
    });
  });

  it("bubbles collection resources from nested sequencers", () => {
    const block = handler({
      name: "inner-step",
      resources: { files: filesCollection },
      execute: (v) => v,
    });
    const inner = sequencer({ name: "inner" }).step(block);
    const outer = sequencer({ name: "outer" }).step(inner);

    expect(outer.declaredResources).toEqual({ files: filesCollection });
  });
});

// ---------------------------------------------------------------------------
// Lifecycle hooks config
// ---------------------------------------------------------------------------

describe("lifecycle hooks", () => {
  it("accepts lifecycle hooks in config", () => {
    const created: string[] = [];
    const updated: string[] = [];
    const deleted: string[] = [];

    const coll = defineResourceCollection({
      pattern: "files/**",
      scope: "session",
      stateSchema: z.object({ lang: z.string().default("text") }),
      onInstanceCreated: (key) => { created.push(key); },
      onInstanceUpdated: (key) => { updated.push(key); },
      onInstanceDeleted: (key) => { deleted.push(key); },
    });

    expect(coll.onInstanceCreated).toBeDefined();
    expect(coll.onInstanceUpdated).toBeDefined();
    expect(coll.onInstanceDeleted).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Owner-private collections: the declaration's shape, checked at definition
// ---------------------------------------------------------------------------

describe("defineResourceCollection · ownerPrivate", () => {
  const drafts = (overrides: Record<string, unknown> = {}) =>
    defineResourceCollection({
      pattern: "drafts/[owner]/[id]",
      ownerPrivate: { param: "owner" },
      scope: "org",
      stateSchema: z.object({}).passthrough(),
      ...overrides,
    } as Parameters<typeof defineResourceCollection>[0]);

  it("defines a collection that names its owner parameter once, with no browser read", () => {
    const collection = drafts();
    expect(collection.ownerPrivate).toEqual({ param: "owner" });
    // A spread copy keeps the declaration: it is a field, not a brand.
    expect({ ...collection }.ownerPrivate).toEqual({ param: "owner" });
  });

  it("refuses each browser read, since the browser routes would hand rows to every member", () => {
    const refusal = 'Owner-private collection "drafts/[owner]/[id]" must not enable a browser read.';
    expect(() => drafts({ client: { state: { read: true } } })).toThrow(refusal);
    expect(() => drafts({ client: { content: { read: true } } })).toThrow(refusal);
    expect(() => drafts({ client: { content: { prefetch: true } } })).toThrow(refusal);
    // A browser write is not a read: the owner may still create through it.
    expect(() => drafts({ client: { content: { create: true } } })).not.toThrow();
  });

  it("refuses a parameter the pattern lacks, or declares more than once", () => {
    expect(() => drafts({ ownerPrivate: { param: "author" } })).toThrow(
      'Owner-private collection "drafts/[owner]/[id]" must declare parameter "author" exactly once.'
    );
    expect(() => drafts({ pattern: "drafts/[owner]/[owner]" })).toThrow(
      'Owner-private collection "drafts/[owner]/[owner]" must declare parameter "owner" exactly once.'
    );
  });

  it('refuses "**", because the owner has to sit at one known segment', () => {
    expect(() => drafts({ pattern: "drafts/[owner]/**" })).toThrow(
      'Owner-private collection "drafts/[owner]/**" must not use "**": its owner sits at one segment.'
    );
  });
});

// ---------------------------------------------------------------------------
// Owner-writes collections: the scope reads every row, only its owner writes it
// ---------------------------------------------------------------------------

describe("defineResourceCollection · ownerWrites", () => {
  const entries = (overrides: Record<string, unknown> = {}) =>
    defineResourceCollection({
      pattern: "entries/[project]/[owner]/[entry]",
      ownerWrites: { param: "owner" },
      scope: "org",
      stateSchema: z.object({}).passthrough(),
      ...overrides,
    } as Parameters<typeof defineResourceCollection>[0]);

  it("defines a collection that names its owner parameter once", () => {
    const collection = entries();
    expect(collection.ownerWrites).toEqual({ param: "owner" });
    expect({ ...collection }.ownerWrites).toEqual({ param: "owner" });
  });

  it("allows a browser read, since every row is readable by the whole scope", () => {
    expect(() => entries({ client: { state: { read: true }, content: { read: true, prefetch: true } } })).not.toThrow();
  });

  it("refuses a parameter the pattern lacks, or declares more than once", () => {
    expect(() => entries({ ownerWrites: { param: "author" } })).toThrow(
      'Owner-writes collection "entries/[project]/[owner]/[entry]" must declare parameter "author" exactly once.'
    );
    expect(() => entries({ pattern: "entries/[owner]/[owner]" })).toThrow(
      'Owner-writes collection "entries/[owner]/[owner]" must declare parameter "owner" exactly once.'
    );
  });

  it('refuses "**", because the owner has to sit at one known segment', () => {
    expect(() => entries({ pattern: "entries/[owner]/**" })).toThrow(
      'Owner-writes collection "entries/[owner]/**" must not use "**": its owner sits at one segment.'
    );
  });

  it("refuses an eviction policy, which would delete another user's resource on a create", () => {
    expect(() => entries({ maxInstances: 5, eviction: "lru" })).toThrow(
      'Owner-writes collection "entries/[project]/[owner]/[entry]" must not evict: an eviction would delete another user\'s resource.'
    );
    expect(() => entries({ maxInstances: 5, eviction: "none" })).not.toThrow();
  });

  it("refuses ownerPrivate beside it: a row has one owner rule", () => {
    expect(() => entries({ ownerPrivate: { param: "owner" } })).toThrow(
      'Collection "entries/[project]/[owner]/[entry]" declares both ownerPrivate and ownerWrites; choose one.'
    );
  });
});

describe("ownerSegment", () => {
  it("is ~ plus the escaped user id, one segment whatever the id holds", () => {
    expect(ownerSegment("alice")).toBe("~alice");
    expect(ownerSegment("bob/x")).toBe("~bob%2Fx");
    expect(ownerSegment("~eve")).toBe("~%7Eeve");
    expect(ownerSegment("bob/x")).not.toContain("/");
  });
});
