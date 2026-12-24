/**
 * A session field's schema may come from another package's copy of zod: an npm install nests one
 * per package when a dependency's peer pins another zod at the top of `node_modules`, and
 * a field another package declares then reaches workforce as such a schema.
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z, type z as Zod } from "zod";
import { sessionFieldSchema } from "../src/workers/session-fields";

let dir: string;
let other: typeof Zod;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "zod-copy-"));
  cpSync(dirname(createRequire(import.meta.url).resolve("zod/package.json")), join(dir, "zod"), { recursive: true });
  other = ((await import(pathToFileURL(join(dir, "zod", "index.js")).href)) as { z: typeof Zod }).z;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("takes a session field whose schema another copy of zod made; refuses one that isn't a schema, and a key it doesn't take", () => {
  expect(sessionFieldSchema.safeParse({ schema: other.string().nullable() }).success).toBe(true);
  expect(sessionFieldSchema.safeParse({ schema: "string" }).success).toBe(false);
  expect(sessionFieldSchema.safeParse({ schema: z.string(), written: "open" }).success).toBe(false);
});
