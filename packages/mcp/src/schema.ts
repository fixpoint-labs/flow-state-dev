/**
 * Zod → JSON Schema conversion for MCP tool input schemas.
 *
 * Core's `inlinedJsonSchema` (draft-07, every reference inlined, so the
 * schema is self-contained as MCP clients want it), with:
 *   - the `$schema` key dropped: MCP clients tolerate it but it's noise;
 *   - empty Zod objects produce `{ type: "object" }` with explicit
 *     `additionalProperties: false`, which is what the spec requires for
 *     parameterless tools.
 *
 * Draft-07 output is also valid JSON Schema 2020-12, the dialect MCP reads
 * when a schema names none: an exclusive bound is a number in both.
 */
import type { ZodTypeAny } from "zod";
import { inlinedJsonSchema } from "@flow-state-dev/core/internal";

/** JSON Schema object shape — minimal, only the fields we touch. */
export type JsonSchemaObject = {
  type: string;
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean | unknown;
  [key: string]: unknown;
};

/**
 * Convert a Zod schema to a JSON Schema suitable for MCP `tools/list`
 * `inputSchema`. The result always has `type: "object"` at the top level
 * — MCP requires tool inputs to be objects.
 */
export function toolInputJsonSchema(schema: ZodTypeAny): JsonSchemaObject {
  const json = inlinedJsonSchema(schema);

  // Drop `$schema` — MCP clients tolerate it but it's noise.
  delete json.$schema;

  if (
    json.type !== "object" ||
    json.properties === undefined ||
    (typeof json.properties === "object" && Object.keys(json.properties as object).length === 0)
  ) {
    return {
      type: "object",
      properties: {},
      additionalProperties: false
    };
  }

  return json as JsonSchemaObject;
}
