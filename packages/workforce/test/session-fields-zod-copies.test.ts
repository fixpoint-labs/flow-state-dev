/**
 * A session field's schema may come from another package's copy of zod: an npm install nests one
 * per package when a dependency's peer pins another zod at the top of `node_modules`, and
 * harness-manager's `codeWith` and `codingRun` fields then reach workforce as such schemas.
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { z as Zod } from "zod";
import { sessionFieldSchema } from "../src/workers/session-fields";

let dir: string;
let other: typeof Zod;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "zod-copy-"));
  cpSync(dirname(createRequire(import.meta.url).resolve("zod/package.json")), join(dir, "zod"), { recursive: true });
  other = ((await import(pathToFileURL(join(dir, "zod", "index.js")).href)) as { z: typeof Zod }).z;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("takes a session field whose schema another copy of zod made, and still refuses one that isn't a schema", () => {
  expect(sessionFieldSchema.safeParse({ schema: other.string().nullable(), written: "server" }).success).toBe(true);
  expect(sessionFieldSchema.safeParse({ schema: "string", written: "server" }).success).toBe(false);
});
