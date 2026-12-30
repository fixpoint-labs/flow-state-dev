// FIX-2894.
/**
 * A zod schema as one self-contained JSON Schema document (draft-07), for a
 * reader that takes it whole, such as a model reading what a tool or a
 * delegate takes: every definition inlined, so it holds no `$ref` and no
 * `definitions`. Through the same `zod-to-json-schema` core uses everywhere
 * else, so no package keeps a converter of its own.
 */
import type { ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

/**
 * `schema` as a draft-07 JSON Schema with every reference inlined.
 *
 * @param schema The zod schema. A recursive one has no inlined form: its
 *   recursion is cut where it repeats, as `zod-to-json-schema` cuts it.
 * @param options.extend Called with each zod definition converted; the keys
 *   it returns are added to that definition's node. The app kit marks a
 *   `trustedOnly` field with it.
 */
export function inlinedJsonSchema(
  schema: ZodTypeAny,
  options: { extend?: (def: unknown) => Record<string, unknown> | undefined } = {},
): Record<string, unknown> {
  const { extend } = options;
  return zodToJsonSchema(schema, {
    target: "jsonSchema7",
    $refStrategy: "none",
    ...(extend === undefined ? {} : { postProcess: (json, def) => (json === undefined ? json : { ...json, ...extend(def) }) }),
  }) as Record<string, unknown>;
}
