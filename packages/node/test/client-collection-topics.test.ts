/**
 * A client reads a collection item by topic, whatever `/` the topic holds,
 * against a real `serve()` host.
 *
 * The item routes share a `*topic` wildcard, and the content route is the
 * state route plus `/content`. A topic sent with its slashes exposed is read
 * back as route separators, so the topic `a/content`'s state read lands on
 * item `a`'s content route: the caller gets another item's content. Each read
 * has to reach its own item.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { defineFlow, defineResource, defineResourceCollection, handler } from "@flow-state-dev/core";
import { createClient } from "@flow-state-dev/client";
import { z } from "zod";
import { serve, type ServeHandle } from "../src/serve";

const files = defineResourceCollection({
  scope: "session",
  pattern: "files/**",
  stateSchema: z.object({ title: z.string().default("") }),
  client: { content: { read: true, create: true, update: true, delete: true }, state: { read: true } },
});

const cover = defineResource({ scope: "session", stateSchema: z.object({}), client: { content: { read: true } } });

/** Saves a file on the item `topic` names, or on the single resource. */
const save = handler({
  name: "save",
  inputSchema: z.object({ topic: z.string().optional(), bytes: z.array(z.number()) }),
  resources: { files, cover },
  execute: async ({ topic, bytes }, ctx) => {
    const ref = topic === undefined ? ctx.resources.cover : await ctx.resources.files.get(topic);
    await ref.writeFile({ bytes: new Uint8Array(bytes), mediaType: "image/png" });
    return { ok: true };
  },
});

const filesFlow = defineFlow({
  kind: "files",
  actions: {
    run: {
      inputSchema: z.object({}),
      block: handler({ name: "noop", resources: { files }, execute: () => ({ ok: true }) }),
    },
    save: { block: save },
  },
})();

const TOPICS = ["a", "a/content", "notes/2026"] as const;

const handles: ServeHandle[] = [];
afterEach(async () => {
  while (handles.length > 0) await handles.pop()!.close();
});

/** A host holding one item per topic, each with its own content. */
async function hostWithItems() {
  const flowState = createFlowState({
    flows: [filesFlow],
    modelResolver: createMockModelResolver({}),
    stores: { default: { primary: inMemoryStores() } },
  });
  const handle = await serve(flowState, { port: 0, host: "127.0.0.1" });
  handles.push(handle);
  await flowState.ready();
  const client = createClient({ userId: "alice", baseUrl: `http://127.0.0.1:${handle.port}` });
  await client.flow("files").createSession({ sessionId: "s_1" });
  for (const topic of TOPICS) {
    await client.resources.createCollectionResource("s_1", "files", { topic, content: `body of ${topic}` });
  }
  return client;
}

describe("a client's collection item reads", () => {
  it("reads each topic's own state, including one ending in /content", async () => {
    const client = await hostWithItems();
    for (const topic of TOPICS) {
      const state = await client.resources.getCollectionResourceState("s_1", "files", topic);
      expect(state).toMatchObject({ topic });
    }
  });

  it("reads each topic's own content", async () => {
    const client = await hostWithItems();
    for (const topic of TOPICS) {
      const read = await client.resources.getCollectionResourceContent("s_1", "files", topic);
      expect(read).toMatchObject({ content: `body of ${topic}` });
    }
  });

  it("reads the file an item's content is, as a Blob of its type, whatever the topic", async () => {
    const client = await hostWithItems();
    const bytes = new Uint8Array([0x89, 0x50, 0xff, 0]);
    for (const topic of TOPICS) {
      const saved = await client.flow("files").send("save", { topic, bytes: [...bytes] }, { sessionId: "s_1" });
      await saved.result();
      const file = await client.resources.getCollectionResourceFile("s_1", "files", topic);
      expect(file.type).toBe("image/png");
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
      const read = await client.resources.getCollectionResourceContent("s_1", "files", topic);
      expect(read).toMatchObject({ content: null, file: { mediaType: "image/png", size: 4 } });
    }
    await (await client.flow("files").send("save", { bytes: [...bytes] }, { sessionId: "s_1" })).result();
    expect((await client.resources.getResourceFile("s_1", "cover")).size).toBe(4);
  });

  it("rejects a file read of an item whose content is text", async () => {
    const client = await hostWithItems();
    await expect(client.resources.getCollectionResourceFile("s_1", "files", "a")).rejects.toMatchObject({ status: 404 });
  });
});
