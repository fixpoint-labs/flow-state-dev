/**
 * The app both servers run: two flows over the same resources. `saver` saves
 * and `cleaner` deletes, so a delete never comes from the flow that saved.
 *
 * Two controls save the way an app had to before a resource could hold a file:
 * `as-text` puts the bytes through `writeContent`, and `kept-by-hand` keeps them
 * for the user and writes the reference in the resource.
 */
import { defineFlow, defineResourceCollection, handler } from "@flow-state-dev/core";
import { keepBytesForUser } from "@flow-state-dev/core/internal";
import { deserialize, serialize } from "node:v8";
import type { StoreAdapter, StoreRegistry } from "@flow-state-dev/engine";
import { z } from "zod";
import { bytesOf } from "./input.mts";

type BlobStore = NonNullable<StoreRegistry["blobs"]>;

const stateSchema = z.object({ note: z.string().default("") });
const client = { content: { read: true } } as const;
const resources = {
  mine: defineResourceCollection({ pattern: "mine/**", scope: "user", stateSchema, client }),
  team: defineResourceCollection({ pattern: "team/**", scope: "org", stateSchema, client }),
  own: defineResourceCollection({ pattern: "own/**", scope: "session", stateSchema, client }),
};

const where = z.object({ in: z.enum(["mine", "team", "own"]), key: z.string() });
const made = z.object({ seed: z.string(), mediaType: z.string(), filename: z.string(), size: z.number().optional(), width: z.number().optional() });
const control = process.env.GOAL_CONTROL ?? "";
const codeOf = (error: unknown): string => (error as { code?: string }).code ?? String(error);

const save = handler({
  name: "save",
  inputSchema: where.extend({ file: made }),
  resources,
  execute: async ({ in: name, key, file }, ctx) => {
    const { mediaType, filename } = file;
    const bytes = bytesOf(file);
    const ref = await ctx.resources[name].getOrCreate(key);
    try {
      if (control === "as-text") await ref.writeContent(new TextDecoder().decode(bytes));
      else if (control === "kept-by-hand") {
        const [kept] = await keepBytesForUser(ctx, [{ bytes, mediaType, filename }]);
        await ref.writeContent(kept!.data as string);
      } else await ref.writeFile({ bytes, mediaType, filename });
      return { code: null };
    } catch (error) {
      return { code: codeOf(error) };
    }
  },
});


/** The other way a block keeps a file: for a task, not in a resource. */
const keep = handler({
  name: "keep",
  inputSchema: z.object({ file: made }),
  execute: async ({ file }, ctx) => {
    try {
      await keepBytesForUser(ctx, [{ bytes: bytesOf(file), mediaType: file.mediaType, filename: file.filename }]);
      return { code: null };
    } catch (error) {
      return { code: codeOf(error) };
    }
  },
});

const remove = handler({
  name: "remove",
  inputSchema: where,
  resources,
  execute: async ({ in: name, key }, ctx) => {
    await ctx.resources[name].delete(key);
    return { ok: true };
  },
});

export const flows = [
  defineFlow({ kind: "saver", resources, actions: { save: { block: save }, keep: { block: keep } } })(),
  defineFlow({ kind: "cleaner", resources, actions: { remove: { block: remove } } })(),
];

/** Who is asking: headers, standing in for sign-in. */
export const resolvePrincipal = (context: { request?: Request }) => {
  const userId = context.request?.headers.get("x-user");
  const orgId = context.request?.headers.get("x-org");
  return userId && orgId ? { userId, orgId } : null;
};

/** A blob store in another process, reached only through the `BlobStore` interface. */
export function remoteBlobs(url: string): StoreAdapter {
  const call = (method: string) => async (...args: unknown[]) => {
    const answer = await fetch(`${url}/${method}`, { method: "POST", body: serialize(args) });
    const { value, error } = deserialize(Buffer.from(await answer.arrayBuffer())) as { value?: unknown; error?: string };
    if (error !== undefined) throw new Error(error);
    return value;
  };
  const methods = Object.fromEntries(["put", "head", "read", "claim", "release", "confirm", "deleteOwner", "delete"].map((name) => [name, call(name)]));
  const blobs = { local: false, persists: true, ...methods } as unknown as BlobStore;
  return { capabilities: ["blobs"], resolve: async () => ({ blobs }) };
}
