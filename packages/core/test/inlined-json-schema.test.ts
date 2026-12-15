/**
 * `inlinedJsonSchema`'s `extend` hook: the one way a package adds keys to a
 * converted node (the app kit's `x-fsd-trustedOnly`), so no package keeps a
 * converter of its own.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { inlinedJsonSchema } from "../src/internal";

describe("inlinedJsonSchema", () => {
  it("adds what extend returns to the node of each definition it marks, wrapped or not", () => {
    const marked = (schema: z.ZodTypeAny) => new (schema.constructor as new (def: object) => z.ZodTypeAny)({ ...schema._def, mark: true });
    const json = inlinedJsonSchema(z.object({ a: marked(z.string()).optional(), b: z.string() }), {
      extend: (def) => ((def as { mark?: boolean }).mark === true ? { "x-mark": true } : undefined),
    }) as { properties: Record<string, Record<string, unknown>> };
    expect(json.properties.a).toEqual({ type: "string", "x-mark": true });
    expect(json.properties.b).toEqual({ type: "string" });
  });

  it("is unchanged with no extend", () => {
    expect(inlinedJsonSchema(z.object({ b: z.string() }))).toMatchObject({ type: "object", properties: { b: { type: "string" } } });
  });
});
