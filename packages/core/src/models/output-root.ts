/**
 * What kind of root a generator's `outputSchema` has, as the model call sees it.
 *
 * One rule, one home. A generator sends a **bare** `z.string()` root as a plain
 * text request and forwards every other root to the provider as a
 * structured-output root, which must be an object. The predicate lives here so a
 * caller outside `generator.ts` tests the same rule the generator routes on,
 * rather than restating it and drifting — a wrapped string like
 * `z.string().nullable()` is *not* text here, and must not be treated as text
 * anywhere else either.
 */
import type { ZodTypeAny } from "zod";
import { getZodTypeName } from "../helpers/zod-introspect";

/**
 * True when `schema` is a bare `z.string()` — the one root a generator asks for
 * as plain text. A wrapper (`.nullable()`, `.optional()`, `.refine()`) is not
 * text: it goes to the provider as a structured-output root.
 */
export function isTextOutputSchema(schema: ZodTypeAny): boolean {
  return getZodTypeName(schema) === "ZodString";
}
