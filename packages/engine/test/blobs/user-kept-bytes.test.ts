/**
 * New files a block made, kept in a user's own scope through core's
 * `keepBytesForUser`: bytes with no reference to copy from (a screenshot a
 * coding run's capture took). They are owned as kept copies are, so they read
 * through the read route for their user only, and nobody else.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import { ATTACHMENT_LIMITS, parseBlobRef } from "@flow-state-dev/core/attachments";
import { keepBytesForUser, UserAttachmentsUnavailableError, type NewUserFile } from "@flow-state-dev/core/internal";
import type { FileContent } from "@flow-state-dev/core/items";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createFlowApiRouter, createFlowRegistry, type StoreRegistry } from "../../src";
import { AttachmentUnavailableError } from "../../src/blobs/attachments";
import { createMemoryBlobStore } from "../../src/blobs/memory-blob-store";
import { createInMemoryStores } from "../../src/host";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

const byHeader = (context: { request?: Request }) => {
  const user = context.request?.headers.get("x-user");
  return user === null || user === undefined ? null : { userId: user, orgId: "acme" };
};

function setup(withBlobs = true) {
  /** What the next `make` keeps, and what it got back. */
  const made: { files: NewUserFile[]; kept: FileContent[]; error?: unknown } = { files: [], kept: [] };
  const make = handler({
    name: "make",
    inputSchema: z.object({ message: z.string() }),
    outputSchema: z.object({ ok: z.boolean() }),
    execute: async (_value, ctx) => {
      try {
        made.kept = await keepBytesForUser(ctx, made.files);
      } catch (error) {
        made.error = error;
      }
      return { ok: true };
    },
  });
  const registry = createFlowRegistry();
  registry.register(defineFlow({ kind: "board", actions: { make: { block: make, userMessage: (i) => i.message } } })());
  const blobs = createMemoryBlobStore();
  /** Every id stored, so a test can tell nothing was left behind. */
  const stored: string[] = [];
  const put = blobs.put.bind(blobs);
  blobs.put = (input) => (stored.push(input.id), put(input));
  const stores: StoreRegistry = { ...createInMemoryStores(), ...(withBlobs ? { blobs } : {}) };
  const router = createFlowApiRouter({ registry, stores, resolvePrincipal: byHeader });
  const call = (method: "GET" | "POST", path: string, user: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("x-user", user);
    const url = new URL(`http://localhost/api/flows/${path}`);
    return router[method](new Request(url, { ...init, method, headers }), {
      params: { path: url.pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent) },
    });
  };
  const send = async (user: string, session: string) => {
    const response = await call("POST", `board/${session}/actions/make`, user, {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { message: "make" } }),
    });
    expect(response.status).toBe(202);
    const id = ((await response.json()) as { request: { id: string } }).request.id;
    for (let i = 0; i < 200; i += 1) {
      const record = await stores.request.get(id);
      if (record !== undefined && record.status !== "in_progress") return record;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`request ${id} never finished`);
  };
  return { made, blobs, stored, call, send };
}

describe("new files a block keeps in a user's own scope", () => {
  it("serve their bytes through the read route to that user, and to nobody else", async () => {
    const { made, call, send } = setup();
    made.files = [{ bytes: PNG, mediaType: "image/png", filename: "sidebar.png" }];
    await send("alice", "s_run");
    expect(made.error).toBeUndefined();
    expect(made.kept).toEqual([{ type: "file", mediaType: "image/png", filename: "sidebar.png", data: expect.stringMatching(/^fsd-blob:/) }]);
    const id = parseBlobRef(made.kept[0]!.data)!;
    const mine = await call("GET", `blobs/${id}`, "alice");
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-type")).toMatch(/^image\/png/);
    expect(new Uint8Array(await mine.arrayBuffer())).toEqual(PNG);
    // Another session of the same user reads it too: the file is the user's, not the session's.
    expect((await call("GET", `blobs/${id}`, "alice")).status).toBe(200);
    expect((await call("GET", `blobs/${id}`, "bob")).status).toBe(404);
  });

  it("keep nothing when one file is over the size limit", async () => {
    const { made, blobs, stored, send } = setup();
    made.files = [
      { bytes: PNG, mediaType: "image/png", filename: "small.png" },
      { bytes: new Uint8Array(ATTACHMENT_LIMITS.maxFileBytes + 1), mediaType: "image/png", filename: "huge.png" },
    ];
    await send("alice", "s_run");
    expect(made.error).toBeInstanceOf(Error);
    expect(made.kept).toEqual([]);
    for (const id of stored) expect(await blobs.head(id)).toBeUndefined();
  });

  it("keep nothing, and fail as a copy does, when a new file can't be claimed", async () => {
    const { made, blobs, stored, send } = setup();
    // The second file's claim fails: the one ownership protocol says so with one error, and rolls back the first.
    const claim = blobs.claim.bind(blobs);
    let claims = 0;
    blobs.claim = (id, input) => ((claims += 1) === 2 ? Promise.resolve("not-found" as const) : claim(id, input));
    made.files = [
      { bytes: PNG, mediaType: "image/png", filename: "a.png" },
      { bytes: PNG, mediaType: "image/png", filename: "b.png" },
    ];
    await send("alice", "s_run");
    expect(made.error).toBeInstanceOf(AttachmentUnavailableError);
    expect(made.kept).toEqual([]);
    expect(stored).toHaveLength(2);
    for (const id of stored) expect(await blobs.head(id)).toBeUndefined();
  });

  it("are refused, by name, on a server that keeps no files", async () => {
    const { made, send } = setup(false);
    made.files = [{ bytes: PNG, mediaType: "image/png" }];
    await send("alice", "s_run");
    expect(made.error).toBeInstanceOf(UserAttachmentsUnavailableError);
  });
});
