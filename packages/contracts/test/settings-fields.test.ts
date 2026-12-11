// FIX-3180 D1: a plugin's settings page draws every field it can and shows the rest read-only, where
// the suspension form's whole-form rule would drop the page to nothing on one field it can't draw.
import { describe, expect, it } from "vitest";
import { analyzeResumeSchema, analyzeSettingsSchema } from "../src/types/suspension";

const config = {
  type: "object",
  required: ["greeting"],
  properties: {
    greeting: { type: "string", title: "Greeting", description: "What it says first" },
    tone: { type: "string", enum: ["warm", "dry"] },
    retries: { type: "integer" },
    loud: { type: "boolean" },
    limits: { type: "object", properties: { perHour: { type: "number" }, inner: { type: "object", properties: { deep: { type: "string" } } } } },
    tags: { type: "array", items: { type: "string" } },
    ports: { type: "array", items: { type: "integer" } },
    channels: { type: "array", items: { type: "string", enum: ["a", "b"] } },
    setup: { type: "string", "x-fsd-trustedOnly": true },
    either: { anyOf: [{ type: "string" }, { type: "number" }] },
    rows: { type: "array", items: { type: "object", properties: { a: { type: "string" } } } },
  },
};

describe("analyzeSettingsSchema", () => {
  it("classes each property on its own: scalars as the suspension form does, objects as fieldsets, scalar arrays as lists, the rest read-only", () => {
    const fields = analyzeSettingsSchema(config)!;
    expect(Object.fromEntries(fields.map((f) => [f.key, f.kind]))).toEqual({
      greeting: "string",
      tone: "enum",
      retries: "number",
      loud: "boolean",
      limits: "object",
      tags: "list",
      ports: "list",
      channels: "enum-multi",
      setup: "string",
      either: "readonly",
      rows: "readonly",
    });
    expect(fields[0]).toMatchObject({ label: "Greeting", required: true, description: "What it says first" });
    const limits = fields.find((f) => f.key === "limits")!;
    expect(limits.fields!.map((f) => [f.key, f.kind])).toEqual([["perHour", "number"], ["inner", "object"]]);
    expect(limits.fields![1]!.fields).toEqual([{ key: "deep", label: "deep", kind: "string", required: false, description: undefined, options: undefined }]);
    expect(fields.find((f) => f.key === "ports")!.itemKind).toBe("number");
    expect(fields.find((f) => f.key === "setup")!.trustedOnly).toBe(true);
    expect(fields.find((f) => f.key === "greeting")!.trustedOnly).toBeUndefined();
  });

  it("leaves the suspension form's whole-form rule as it was: the same schema is out of its bounds", () => {
    expect(analyzeResumeSchema(config)).toBeNull();
  });

  it("is null for a schema that isn't an object with properties", () => {
    expect(analyzeSettingsSchema(undefined)).toBeNull();
    expect(analyzeSettingsSchema({ type: "string" })).toBeNull();
    expect(analyzeSettingsSchema({ type: "object" })).toBeNull();
  });
});
