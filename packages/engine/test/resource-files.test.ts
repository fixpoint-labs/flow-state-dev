// FIX-367.
/**
 * A resource's content can be a file: a block saves bytes with `writeFile`,
 * and whoever may read the resource gets the same bytes back, until the
 * resource is deleted. On the real path (`runAction` → a block → the stores,
 * and the router for a browser's calls).
 *
 * Why these matter: an app that can't keep a file with its record keeps it in
 * a folder of its own, where nobody else can read it and nothing deletes it.
 * So the file has to follow the record in every way: who reads it, what
 * replaces it, and what takes it away.
 */
import { describe, expect, it } from "vitest";
import { defineFlow, defineResource, defineResourceCollection, defineView, handler } from "@flow-state-dev/core";
import { keepBytesForUser } from "@flow-state-dev/core/internal";
import { z } from "zod";
import { createFlowApiRouter, createFlowRegistry, runAction, type StoreRegistry } from "../src";
import { createInMemoryStores, declareEphemeralDisk } from "../src/host";
import { createMemoryBlobStore } from "../src/blobs/memory-blob-store";
import { createHostDiskState } from "../src/blobs/host-disk";
import type { BlobStore } from "../src/blobs/types";
import { runView } from "../src/execution/runView";

const ORG = "acme";
const state = z.object({ title: z.string().default("") });
const client = { content: { read: true, create: true, update: true, delete: true }, state: { read: true } } as const;

const files = defineResourceCollection({ pattern: "files/**", scope: "session", stateSchema: state, client });
const few = defineResourceCollection({ pattern: "few/*", scope: "session", stateSchema: state, maxInstances: 1, eviction: "oldest" });
const mine = defineResourceCollection({ pattern: "mine/**", scope: "user", stateSchema: state, client, prefetchMode: "lazy" });
const team = defineResourceCollection({ pattern: "team/**", scope: "org", stateSchema: state, client });
const hidden = defineResourceCollection({ pattern: "hidden/**", scope: "org", stateSchema: state, client: { state: { read: true } } });
const line = defineResourceCollection({ pattern: "line/**", scope: "session", stateSchema: state, sharedToLineage: true, client });
const cover = defineResource({ scope: "session", stateSchema: state, client: { content: { read: true, prefetch: true } }, content: "no cover yet" });
const card = defineResource({ scope: "session", stateSchema: state, contentTemplateRef: "cover" });

type Op = (ctx: any) => Promise<unknown>;
let op: Op = async () => null;
/** What the last block got back: its value, or the error it met. */
let last: { ok?: unknown; error?: Error & { code?: string } } = {};

const act = handler({
  name: "act",
  inputSchema: z.object({}),
  outputSchema: z.object({}),
  execute: async (_input, ctx) => {
    try {
      last = { ok: await op(ctx) };
    } catch (error) {
      last = { error: error as Error };
    }
    return {};
  }
});

const fixed = defineResource({ scope: "session", stateSchema: state, writable: false });

/** One user's badge: flow one keeps its own, flow two the shared one, under the same key. */
const badge = (flowIsolation: boolean) => defineResource({ scope: "user", flowIsolation, stateSchema: state, client: { content: { read: true } } });

const resources = { files, few, mine, team, hidden, line, cover, card, fixed };
const flowOf = (kind: string) =>
  defineFlow({
    kind,
    actions: { act: { block: act } },
    views: { look: defineView({ scope: "session", block: act }) },
    resources: { ...resources, badge: badge(kind === "one") }
  })();

/** Who is asking: the `x-user` and `x-org` headers. */
const byHeader = (context: { request?: Request }) => {
  const user = context.request?.headers.get("x-user");
  return user === null || user === undefined ? null : { userId: user, orgId: context.request?.headers.get("x-org") ?? ORG };
};

type Who = { user?: string; org?: string; session?: string; flow?: "one" | "two"; tenantId?: string };

function setup(options: { blobs?: boolean; local?: boolean } = {}) {
  const registry = createFlowRegistry();
  const flows = { one: flowOf("one"), two: flowOf("two") };
  registry.register(flows.one);
  registry.register(flows.two);
  /** The files the blob store holds now. */
  const held = new Set<string>();
  const memory = createMemoryBlobStore();
  let failing = false;
  const blobs: BlobStore = {
    ...memory,
    local: options.local === true,
    put: async (input) => {
      held.add(input.id);
      return memory.put(input);
    },
    delete: async (id) => {
      if (failing) {
        failing = false;
        throw new Error("the blob store is away");
      }
      held.delete(id);
      return memory.delete(id);
    }
  };
  const stores: StoreRegistry = { ...createInMemoryStores(), ...(options.blobs === false ? {} : { blobs }) };
  const hostDisk = createHostDiskState();
  const router = createFlowApiRouter({ registry, stores, resolvePrincipal: byHeader, debugEndpointsEnabled: true, debugAllowAnonymousLocal: true });
  /** How many stored files are really there, by reading each. */
  const stored = async () => {
    let count = 0;
    for (const id of held) if ((await memory.head(id)) !== undefined) count += 1;
    return count;
  };
  /** Run `fn` as a block and give back what it returned, or throw what it met. */
  const run = async (fn: Op, who: Who = {}) => {
    op = fn;
    const result = await runAction({
      flow: flows[who.flow ?? "one"],
      actionName: "act",
      input: {},
      sessionId: who.session ?? "s1",
      userId: who.user ?? "ada",
      orgId: who.org ?? ORG,
      ...(who.tenantId !== undefined ? { tenantId: who.tenantId } : {}),
      source: "http",
      stores,
      runtimeConfig: { hostDisk, requestHost: { flows: registry } }
    });
    expect(result.error).toBeUndefined();
    if (last.error !== undefined) throw last.error;
    return last.ok as any;
  };
  /** A browser's call, as `who`. */
  const call = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, who: Who = {}, body?: unknown) => {
    const headers = new Headers({ "x-user": who.user ?? "ada", "x-org": who.org ?? ORG, "content-type": "application/json" });
    if (who.tenantId !== undefined) headers.set("x-tenant-id", who.tenantId);
    const url = new URL(`http://localhost/api/flows/${path}`);
    return (router as any)[method](
      new Request(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }),
      { params: { path: url.pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent) } }
    ) as Promise<Response>;
  };
  /** Say this host wipes its disk, as a host adapter does. */
  const loseDisk = () => {
    hostDisk.persists = false;
  };
  /** The blob store refuses its next delete. */
  const failNextDelete = () => {
    failing = true;
  };
  return { stores, router, run, call, stored, loseDisk, failNextDelete };
}

/** Bytes that are no text: a lone continuation byte, a NUL, and every value. */
const BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0x80, ...Array.from({ length: 256 }, (_, i) => i)]);
const PNG = { bytes: BYTES, mediaType: "image/png", filename: "shot.png" };
const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

describe("writeFile and readFile", () => {
  it("gives a later run the same bytes, type and name back from a collection entry", async () => {
    const { run } = setup();
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    const back = await run(async (ctx) => (await ctx.resources.files.get("a.png")).readFile());
    expect(back).toEqual(PNG);
  });

  it("does the same for a single resource, and for one named through another session", async () => {
    const { run } = setup();
    await run((ctx) => ctx.resources.cover.writeFile(PNG));
    expect(await run((ctx) => ctx.resources.cover.readFile())).toEqual(PNG);
    await run((ctx) => ctx.resources.at({ session: "s1" }).cover.writeFile({ ...PNG, filename: "two.png" }), { session: "s2" });
    expect(await run((ctx) => ctx.resources.at({ session: "s1" }).cover.readFile(), { session: "s2" })).toEqual({ ...PNG, filename: "two.png" });
  });

  it("gives a run that already read the entry the bytes another run saved since", async () => {
    const { run } = setup();
    const next = { bytes: new Uint8Array([9, 9]), mediaType: "image/png" };
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    const other = await run(async (ctx) => {
      const ref = await ctx.resources.files.get("a.png");
      expect(await ref.readFile()).toEqual(PNG);
      return ref;
    });
    await run(async (ctx) => (await ctx.resources.files.get("a.png")).writeFile(next));
    // The first run's own ref, still holding what that run loaded.
    expect(await other.readFile()).toEqual(next);
  });

  it("is not text: readContent answers null, and readFile of text or of nothing says so by name", async () => {
    const { run } = setup();
    const met = await run(async (ctx) => {
      const ref = await ctx.resources.files.getOrCreate("a.png");
      await ref.writeFile(PNG);
      return [await ref.readContent(), await ref.readContentRaw()];
    });
    expect(met).toEqual([null, null]);
    expect(await run(async (ctx) => (await ctx.resources.files.get("a.png")).readContent())).toBeNull();
    await expect(run((ctx) => ctx.resources.cover.readFile())).rejects.toMatchObject({ code: "resource_has_no_file" });
    await expect(run(async (ctx) => (await ctx.resources.files.getOrCreate("none")).readFile())).rejects.toMatchObject({ code: "resource_has_no_file" });
  });

  it("refuses text in the form a stored file's reference has, so nobody can name another's file", async () => {
    const { run, stores } = setup();
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    const raw = (await stores.content.get("session", "s1", "files/a.png"))!;
    await expect(run(async (ctx) => (await ctx.resources.files.getOrCreate("b")).writeContent(raw))).rejects.toMatchObject({ code: "resource_content_reserved" });
    // Anything else that merely starts the same way is text.
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("c")).writeContent("fsd-file: a note about files"));
    expect(await run(async (ctx) => (await ctx.resources.files.get("c")).readContent())).toBe("fsd-file: a note about files");
  });

  it("refuses a file over the limit, a type HTTP can't carry, and a templated resource, saving nothing", async () => {
    const { run, stored } = setup();
    const save = (file: object) => run(async (ctx) => (await ctx.resources.files.getOrCreate("a")).writeFile(file));
    await expect(save({ bytes: new Uint8Array(20 * 1024 * 1024 + 1), mediaType: "image/png" })).rejects.toMatchObject({ code: "resource_file_too_large" });
    await expect(save({ bytes: BYTES, mediaType: "image/png\r\nx-evil: 1" })).rejects.toMatchObject({ code: "resource_file_type_invalid" });
    await expect(run((ctx) => ctx.resources.card.writeFile(PNG))).rejects.toMatchObject({ code: "resource_content_templated" });
    expect(await stored()).toBe(0);
  });

  it("is never a template's text: a template that names a file's resource renders nothing", async () => {
    const { run } = setup();
    await run((ctx) => ctx.resources.cover.writeFile(PNG));
    expect(await run((ctx) => ctx.resources.card.readContent())).toBeNull();
  });
});

describe("one content, and what takes it away", () => {
  it("drops the old file when a file or text replaces it, and the last write wins", async () => {
    const { run, stored } = setup();
    const at = (fn: (ref: any) => Promise<unknown>) => run(async (ctx) => fn(await ctx.resources.files.getOrCreate("a.png")));
    await at((ref) => ref.writeFile(PNG));
    await at((ref) => ref.writeFile({ ...PNG, filename: "two.png" }));
    expect(await stored()).toBe(1);
    expect(await at((ref) => ref.readFile())).toMatchObject({ filename: "two.png" });
    await at((ref) => ref.writeContent("now a note"));
    expect(await stored()).toBe(0);
    expect(await at((ref) => ref.readContent())).toBe("now a note");
    await expect(at((ref) => ref.readFile())).rejects.toMatchObject({ code: "resource_has_no_file" });
  });

  it("goes with its entry, whichever flow deletes it, and in a run that never loaded it", async () => {
    const { run, stored } = setup();
    for (const [name, key] of [["files", "a.png"], ["mine", "b.png"], ["team", "c.png"], ["line", "d.png"]] as const) {
      await run(async (ctx) => (await ctx.resources[name].getOrCreate(key)).writeFile(PNG));
      expect(await stored(), name).toBe(1);
      await run((ctx) => ctx.resources[name].delete(key), name === "mine" || name === "team" ? { flow: "two", session: "s2" } : {});
      expect(await stored(), name).toBe(0);
    }
  });

  it("a save stands when the file it replaces can't be dropped yet, and that file goes with the entry", async () => {
    const { run, stored, failNextDelete } = setup();
    const at = (fn: (ref: any) => Promise<unknown>) => run(async (ctx) => fn(await ctx.resources.mine.getOrCreate("a.png")));
    await at((ref) => ref.writeFile(PNG));
    failNextDelete();
    await at((ref) => ref.writeFile({ ...PNG, filename: "two.png" }));
    expect(await at((ref) => ref.readFile())).toMatchObject({ filename: "two.png" });
    failNextDelete();
    await at((ref) => ref.writeContent("now a note"));
    expect(await at((ref) => ref.readContent())).toBe("now a note");
    expect(await stored()).toBe(2);
    await run((ctx) => ctx.resources.mine.delete("a.png"));
    expect(await stored()).toBe(0);
  });

  it("an entry's delete the blob store fails leaves the file named, so the session's delete takes it", async () => {
    const { run, call, stored, stores, failNextDelete } = setup();
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    failNextDelete();
    await expect(run((ctx) => ctx.resources.files.delete("a.png"))).rejects.toThrow("the blob store is away");
    expect(await stores.content.get("session", "s1", "files/a.png")).toBeDefined();
    expect((await call("DELETE", "sessions/s1")).status).toBe(204);
    expect(await stored()).toBe(0);
  });

  it("goes with an entry a full collection evicts", async () => {
    const { run, stored } = setup();
    await run(async (ctx) => (await ctx.resources.few.create("one")).writeFile(PNG));
    await run(async (ctx) => (await ctx.resources.few.create("two")).writeFile(PNG));
    expect(await stored()).toBe(1);
    expect(await run(async (ctx) => (await ctx.resources.few.create("one")).readContent())).toBeNull();
  });

  it("goes with the session, with a file a crash left no reference to, and leaves the user's own files", async () => {
    const { run, call, stored, stores } = setup();
    await run(async (ctx) => {
      await (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG);
      await (await ctx.resources.files.getOrCreate("b.png")).writeFile(PNG);
      await (await ctx.resources.mine.getOrCreate("kept.png")).writeFile(PNG);
      await ctx.resources.cover.writeFile(PNG);
    });
    // As a crash after the bytes and before the reference would leave it.
    await stores.content.delete("session", "s1", "files/b.png");
    expect(await stored()).toBe(4);
    expect((await call("DELETE", "sessions/s1")).status).toBe(204);
    expect(await stored()).toBe(1);
  });

  it("goes with the session when a crash left a single resource's first file with no reference", async () => {
    const { run, call, stored, stores } = setup();
    await run((ctx) => ctx.resources.cover.writeFile(PNG));
    await stores.content.delete("session", "s1", "cover");
    expect(await stored()).toBe(1);
    expect((await call("DELETE", "sessions/s1")).status).toBe(204);
    expect(await stored()).toBe(0);
  });

  it("a run of a deleted session can neither save nor delete in the next session of that id", async () => {
    const { run, call, stored } = setup();
    const [late, registry] = await run(async (ctx) => [await ctx.resources.files.getOrCreate("a.png"), ctx.resources]);
    expect((await call("DELETE", "sessions/s1")).status).toBe(204);
    // With nobody on the id yet, and once someone else has it.
    await expect(late.writeFile(PNG)).rejects.toMatchObject({ code: "session_not_found" });
    expect(await stored()).toBe(0);
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile({ ...PNG, filename: "bo.png" }), { user: "bo" });
    await expect(late.writeFile(PNG)).rejects.toMatchObject({ code: "session_not_found" });
    await expect(late.writeContent("text")).rejects.toMatchObject({ code: "session_not_found" });
    expect(await bytesOf(await call("GET", "sessions/s1/resources/files/a.png/file", { user: "bo" }))).toEqual(BYTES);
    await expect(registry.files.delete("a.png")).rejects.toMatchObject({ code: "session_not_found" });
    expect(await stored()).toBe(1);
  });

  it("a file a deleted session's run stored anyway is not in the next session of that id", async () => {
    const { run, call, stored, stores } = setup();
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    const raw = (await stores.content.get("session", "s1", "files/a.png"))!;
    // As a save that passed its check just before the delete leaves it.
    await stores.session.delete("s1");
    const met = await run(async (ctx) => {
      await stores.content.set("session", "s1", "files/a.png", raw);
      const ref = await ctx.resources.files.getOrCreate("a.png");
      return [await ref.readContent(), await ref.readFile().catch((error: { code: string }) => error.code)];
    }, { user: "bo" });
    expect(met).toEqual([null, "resource_has_no_file"]);
    expect(await stored()).toBe(0);
    expect((await call("GET", "sessions/s1/resources/files/a.png/file", { user: "bo" })).status).toBe(404);
    expect(await (await call("GET", "sessions/s1/resources/files/a.png/content", { user: "bo" })).json()).toEqual({ ref: "files", topic: "a.png", content: null });
  });

  it("a delete that failed part way can run again, so an entry made again starts with nothing", async () => {
    const { run, stored, failNextDelete } = setup();
    await run(async (ctx) => (await ctx.resources.mine.getOrCreate("a.png")).writeFile(PNG));
    failNextDelete();
    await expect(run((ctx) => ctx.resources.mine.delete("a.png"))).rejects.toThrow("the blob store is away");
    await run((ctx) => ctx.resources.mine.delete("a.png"));
    expect(await stored()).toBe(0);
    expect(await run(async (ctx) => (await ctx.resources.mine.getOrCreate("a.png")).readContent())).toBeNull();
  });

  it("goes with its entry when a crash left no reference to it, and isn't served once the entry is gone", async () => {
    const { run, call, stored, stores } = setup();
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    await stores.content.delete("session", "s1", "files/a.png");
    await run((ctx) => ctx.resources.files.delete("a.png"));
    expect(await stored()).toBe(0);
    // A delete that stopped after the entry's state and before its content.
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("b.png")).writeFile(PNG));
    await stores.resourceState.delete("session", "s1", "files/b.png", "any");
    expect((await call("GET", "sessions/s1/resources/files/b.png/file")).status).toBe(404);
  });
});

describe("a browser reads it by the resource's rules", () => {
  it("serves the same bytes, and the content read says it is a file and what kind", async () => {
    const { run, call } = setup();
    await run(async (ctx) => {
      await (await ctx.resources.files.getOrCreate("dir/a.png")).writeFile(PNG);
      await ctx.resources.cover.writeFile(PNG);
    });
    for (const path of ["sessions/s1/resources/files/dir/a.png", "sessions/s1/resources/cover"]) {
      const file = await call("GET", `${path}/file`);
      expect(file.status, path).toBe(200);
      expect(await bytesOf(file)).toEqual(BYTES);
      expect(file.headers.get("content-type")).toBe("image/png");
      const content = await (await call("GET", `${path}/content`)).json();
      expect(content).toMatchObject({ content: null, file: { mediaType: "image/png", filename: "shot.png", size: BYTES.byteLength } });
    }
    const snapshot = await (await call("GET", "sessions/s1/state")).text();
    expect(snapshot).not.toContain("fsd-file");
  });

  it("answers 404 for text, for nothing, and for an entry that is gone; text says no file", async () => {
    const { run, call } = setup();
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("note")).writeContent("hello"));
    expect((await call("GET", "sessions/s1/resources/files/note/file")).status).toBe(404);
    expect((await call("GET", "sessions/s1/resources/files/none/file")).status).toBe(404);
    expect((await call("GET", "sessions/s1/resources/cover/file")).status).toBe(404);
    const content = await (await call("GET", "sessions/s1/resources/files/note/content")).json();
    expect(content).toEqual({ ref: "files", topic: "note", content: "hello" });
  });

  it("serves an org's file to a member who didn't save it, and no one's own file to anyone else", async () => {
    const { run, call } = setup();
    await run(async (ctx) => {
      await (await ctx.resources.team.getOrCreate("a.png")).writeFile(PNG);
      await (await ctx.resources.mine.getOrCreate("a.png")).writeFile(PNG);
      await (await ctx.resources.hidden.getOrCreate("a.png")).writeFile(PNG);
    });
    await run(async () => null, { user: "bo", session: "bo1" });
    await run(async () => null, { user: "ada", org: "other", session: "ada-other" });
    const bo = await call("GET", "sessions/bo1/resources/team/a.png/file", { user: "bo" });
    expect(await bytesOf(bo)).toEqual(BYTES);
    expect((await call("GET", "sessions/s1/resources/mine/a.png/file")).status).toBe(200);
    expect((await call("GET", "sessions/bo1/resources/mine/a.png/file", { user: "bo" })).status).toBe(404);
    expect((await call("GET", "sessions/ada-other/resources/mine/a.png/file", { org: "other" })).status).toBe(404);
    expect((await call("GET", "sessions/ada-other/resources/team/a.png/file", { org: "other" })).status).toBe(404);
    // Another user's session, and a resource that doesn't let a browser read its content.
    expect((await call("GET", "sessions/s1/resources/team/a.png/file", { user: "bo" })).status).not.toBe(200);
    expect((await call("GET", "sessions/s1/resources/hidden/a.png/file")).status).toBe(403);
  });

  it("serves a flow's own copy of a resource only, never the shared one of the same name", async () => {
    const { run, call } = setup();
    await run(async () => null);
    await run((ctx) => ctx.resources.badge.writeFile(PNG), { flow: "two", session: "s2" });
    expect((await call("GET", "sessions/s2/resources/badge/file")).status).toBe(200);
    expect((await call("GET", "sessions/s1/resources/badge/file")).status).toBe(404);
    await run((ctx) => ctx.resources.badge.writeFile({ ...PNG, mediaType: "image/webp" }));
    expect((await call("GET", "sessions/s1/resources/badge/file")).headers.get("content-type")).toBe("image/webp");
  });

  it("opens only a picture in the browser; an SVG or HTML file is a download, whatever its name says", async () => {
    const { run, call } = setup();
    const served = async (mediaType: string) => {
      await run(async (ctx) => (await ctx.resources.files.getOrCreate("x")).writeFile({ bytes: BYTES, mediaType, filename: "a.png" }));
      return (await call("GET", "sessions/s1/resources/files/x/file")).headers;
    };
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) expect((await served(type)).get("content-disposition"), type).toMatch(/^inline/);
    for (const type of ["image/svg+xml", "text/html", "application/xhtml+xml", "application/pdf", "IMAGE/SVG+XML; charset=utf-8"]) {
      const headers = await served(type);
      expect(headers.get("content-disposition"), type).toMatch(/^attachment/);
      expect(headers.get("x-content-type-options"), type).toBe("nosniff");
    }
  });

  it("a browser's own write or delete of the entry drops the file, and can't write a reference", async () => {
    const { run, call, stored, stores } = setup();
    const save = () => run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG));
    await save();
    const raw = (await stores.content.get("session", "s1", "files/a.png"))!;
    const refused = await call("PATCH", "sessions/s1/resources/files/a.png/content", {}, { content: raw });
    expect(refused.status).toBe(400);
    expect((await call("POST", "sessions/s1/resources/files", {}, { topic: "b", content: raw })).status).toBe(400);
    expect((await call("GET", "sessions/s1/resources/files/b/content")).status).toBe(404);
    expect(await stored()).toBe(1);
    expect((await call("PATCH", "sessions/s1/resources/files/a.png/content", {}, { content: "text" })).status).toBe(200);
    expect(await stored()).toBe(0);
    await save();
    expect((await call("DELETE", "sessions/s1/resources/files/a.png")).status).toBe(200);
    expect(await stored()).toBe(0);
  });
});

describe("the paths beside a run and the resource routes", () => {
  it("a read-only resource takes no file, and a view can neither save one nor leave its bytes behind", async () => {
    const { run, stores, stored } = setup();
    await expect(run((ctx) => ctx.resources.fixed.writeFile(PNG))).rejects.toMatchObject({ code: "resource_read_only" });
    await run(async (ctx) => (await ctx.resources.files.getOrCreate("a.png")).writeContent("text"));
    op = async (ctx) => (await ctx.resources.files.get("a.png")).writeFile(PNG);
    last = {};
    await runView({ flow: flowOf("one"), viewName: "look", input: {}, userId: "ada", orgId: ORG, sessionId: "s1", stores }).catch(() => undefined);
    expect(last.error).toMatchObject({ code: "read_only" });
    expect(await stored()).toBe(0);
    // Reading one is a read.
    await run(async (ctx) => (await ctx.resources.files.get("a.png")).writeFile(PNG));
    op = async (ctx) => (await ctx.resources.files.get("a.png")).readFile();
    await runView({ flow: flowOf("one"), viewName: "look", input: {}, userId: "ada", orgId: ORG, sessionId: "s1", stores });
    expect(last.ok).toEqual(PNG);
  });

  it("the debug views show what the file is, never the reference", async () => {
    const { run, call } = setup();
    await run(async (ctx) => {
      await (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG);
      await ctx.resources.cover.writeFile(PNG);
    });
    const list = await (await call("GET", "sessions/s1/debug/resources")).json();
    expect(list.resources.find((entry: { primaryName: string }) => entry.primaryName === "cover")).toMatchObject({ hasContent: true, contentByteLength: BYTES.byteLength, contentType: "image/png" });
    const items = await (await call("GET", "sessions/s1/debug/resources/files/items")).json();
    expect(items.items[0]).toMatchObject({ hasContent: true, contentByteLength: BYTES.byteLength, contentType: "image/png" });
    for (const path of ["cover", "files/a.png"]) {
      expect(await (await call("GET", `sessions/s1/debug/resources/${path}/content`)).text()).toBe(`[file shot.png, image/png, ${BYTES.byteLength} bytes]`);
    }
  });

  it("and so do the debug reads with no session, for a user's and an org's file", async () => {
    const { run, call } = setup();
    for (const [ref, key] of [["mine", "mine/a.png"], ["team", "team/a.png"]] as const) {
      await run(async (ctx) => (await ctx.resources[ref].getOrCreate("a.png")).writeFile(PNG));
      const read = async (path: string) => (await call("GET", `debug/resources${path}`)).text();
      const record = await read(`/one/${ref}/record?key=${key}`);
      expect(JSON.parse(record)).toMatchObject({ hasContent: true, contentByteLength: BYTES.byteLength, contentType: "image/png" });
      expect(await read(`/one/${ref}/content?key=${key}`)).toBe(`[file shot.png, image/png, ${BYTES.byteLength} bytes]`);
      const items = await read(`/one/${ref}/items`);
      expect(JSON.parse(items).items).toMatchObject([{ storageKey: key }]);
      expect(record + items + (await read(""))).not.toContain("fsd-file:");
    }
  });

  it("a session delete that fails part way can run again, and then nothing is left", async () => {
    const { run, call, stored, failNextDelete } = setup();
    await run(async (ctx) => {
      await (await ctx.resources.files.getOrCreate("a.png")).writeFile(PNG);
      await (await ctx.resources.files.getOrCreate("b.png")).writeFile(PNG);
    });
    failNextDelete();
    const failed = await call("DELETE", "sessions/s1").catch(() => undefined);
    expect(failed?.status ?? 500).toBeGreaterThanOrEqual(500);
    expect((await call("DELETE", "sessions/s1")).status).toBe(204);
    expect(await stored()).toBe(0);
  });

  it("a kept attachment opens in the browser by the same rule: an SVG is a download", async () => {
    const { run, call } = setup();
    const [svg, png] = await run((ctx) => keepBytesForUser(ctx, [{ bytes: BYTES, mediaType: "image/svg+xml" }, PNG]));
    const disposition = async (file: { data: string }) => (await call("GET", `blobs/${file.data.slice("fsd-blob:".length)}`)).headers.get("content-disposition");
    expect(await disposition(svg)).toBe("attachment");
    expect(await disposition(png)).toMatch(/^inline/);
  });
});

describe("a file shared down a lineage", () => {
  it("is read by a child session, and is still there when the child is deleted", async () => {
    const { run, call, stores, stored } = setup();
    await run(async (ctx) => (await ctx.resources.line.getOrCreate("a.png")).writeFile(PNG));
    const root = (await stores.session.get("s1"))!;
    await run(async () => null, { session: "child" });
    const child = (await stores.session.get("child"))!;
    await stores.session.set("child", { ...child, parentSessionId: "s1", lineageId: root.lineageId }, "any");
    expect(await run(async (ctx) => (await ctx.resources.line.get("a.png")).readFile(), { session: "child" })).toEqual(PNG);
    expect(await bytesOf(await call("GET", "sessions/child/resources/line/a.png/file"))).toEqual(BYTES);
    expect((await call("DELETE", "sessions/child")).status).toBe(204);
    expect(await stored()).toBe(1);
  });
});

describe("a host that can't keep a file refuses it, by name", () => {
  it("with no blob store, and with one on a disk the host loses, storing nothing", async () => {
    const none = setup({ blobs: false });
    await expect(none.run(async (ctx) => (await ctx.resources.files.getOrCreate("a")).writeFile(PNG))).rejects.toMatchObject({ code: "attachments_not_configured" });
    expect(await none.stores.content.getAll("session", "s1")).toEqual({});

    const wiped = setup({ local: true });
    wiped.loseDisk();
    await expect(wiped.run(async (ctx) => (await ctx.resources.files.getOrCreate("a")).writeFile(PNG))).rejects.toMatchObject({ code: "attachments_unavailable" });
    await expect(wiped.run((ctx) => keepBytesForUser(ctx, [PNG]))).rejects.toMatchObject({ code: "attachments_unavailable" });
    expect(await wiped.stored()).toBe(0);
    expect(await wiped.stores.content.getAll("session", "s1")).toEqual({});
  });

  it("while text still saves there, and a hosted store on the same host keeps files", async () => {
    const wiped = setup({ local: true });
    wiped.loseDisk();
    await wiped.run((ctx) => ctx.resources.cover.writeContent("text"));
    expect(await wiped.run((ctx) => ctx.resources.cover.readContent())).toBe("text");
    const hosted = setup();
    hosted.loseDisk();
    await hosted.run((ctx) => ctx.resources.cover.writeFile(PNG));
    expect(await hosted.stored()).toBe(1);
  });

  it("reads the disk off the router a run came through", async () => {
    const { router, call, stored, stores } = setup({ local: true });
    declareEphemeralDisk(router);
    op = (ctx) => ctx.resources.cover.writeFile(PNG);
    last = {};
    const response = await call("POST", "one/s1/actions/act", {}, { input: {} });
    expect(response.status).toBe(202);
    const id = ((await response.json()) as { request: { id: string } }).request.id;
    await expect.poll(async () => (await stores.request.get(id))?.status).toBe("completed");
    expect(last.error).toMatchObject({ code: "attachments_unavailable" });
    expect(await stored()).toBe(0);
  });
});
