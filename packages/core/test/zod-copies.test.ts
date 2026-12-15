/**
 * A schema from another copy of zod is still a zod schema. An npm install can give each package its
 * own copy (a dependency's peer pins another zod at the top of `node_modules`), so core recognises a
 * schema by its shape: `isZodSchema` and `isZodObject`, and the edge checks that read through them.
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z as Zod } from "zod";
import { isZodObject, isZodSchema } from "../src/helpers/zod-introspect";
import { defineResource } from "../src/types/resource";

let dir: string;
let other: typeof Zod;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "zod-copy-"));
  cpSync(dirname(createRequire(import.meta.url).resolve("zod/package.json")), join(dir, "zod"), { recursive: true });
  other = ((await import(pathToFileURL(join(dir, "zod", "index.js")).href)) as { z: typeof Zod }).z;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a schema from another copy of zod", () => {
  it("is a separate copy, so instanceof would refuse it", async () => {
    const { z } = await import("zod");
    expect(other.string() instanceof z.ZodType).toBe(false);
  });

  it("is a zod schema, and its object is a ZodObject", () => {
    expect(isZodSchema(other.string())).toBe(true);
    expect(isZodObject(other.object({ a: other.string() }))).toBe(true);
    expect(isZodObject(other.string())).toBe(false);
  });

  it("isn't confused with a value that isn't a schema", () => {
    for (const value of [null, undefined, "z.string()", { safeParse: () => ({ success: true }) }, { _def: {} }]) expect(isZodSchema(value)).toBe(false);
  });

  it("takes edges on a resource", () => {
    const resource = defineResource({ scope: "session", edges: true, stateSchema: other.object({ title: other.string() }) as never });
    expect((resource.stateSchema as { parse(value: unknown): unknown }).parse({ title: "a" })).toEqual({ title: "a", edges: [] });
  });
});
