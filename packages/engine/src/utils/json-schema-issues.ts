// FIX-3180: one JSON Schema check for the resume route and the app kit's plugin settings.
/**
 * Every problem a JSON Schema finds in a value: draft-07, the draft
 * `zod-to-json-schema` emits, with short-circuiting off so every failing
 * field is reported, not just the first.
 */
import { Validator, type Schema } from "@cfworker/json-schema";

/** One problem: where in the value, as the validator's pointer and as path segments, the keyword that failed, and why. */
export interface JsonSchemaIssue {
  /** The validator's `instanceLocation`, a JSON pointer such as `#/a/b`. */
  readonly location: string;
  /** The same place as path segments: `["a", "b"]`; `[]` for the value itself. */
  readonly path: readonly string[];
  readonly keyword: string;
  readonly message: string;
}

/**
 * The problems `schema` finds in `value`, in the validator's order; `[]` when it holds.
 *
 * @throws as the validator does, on an instance it can't check (`undefined`) or an unresolved `$ref`.
 */
export function jsonSchemaIssues(schema: Record<string, unknown>, value: unknown): JsonSchemaIssue[] {
  const result = new Validator(schema as Schema, "7", false).validate(value);
  if (result.valid) return [];
  return result.errors.map((unit) => ({
    location: unit.instanceLocation,
    // A pointer escapes "~" as "~0" and "/" as "~1": a segment is the key it names.
    path: unit.instanceLocation.replace(/^#?\/?/, "").split("/").filter((part) => part !== "").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~")),
    keyword: unit.keyword,
    message: unit.error,
  }));
}
