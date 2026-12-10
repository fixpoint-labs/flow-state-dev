// FIX-3176 (epic FIX-3165).
/**
 * `trustedOnly`: the mark on a config field the host acts on with authority —
 * a command it spawns, an identity, a path it edits, the harness it runs — so
 * that no folder the operator hasn't trusted can set it.
 *
 * The mark lives on the schema's definition under the JSON Schema keyword it
 * carries there, `"x-fsd-trustedOnly"`, and is found **by shape**, never by
 * zod identity: an install can hold several copies of zod, so `instanceof` and
 * a brand from one copy miss a schema built by another.
 */
import type { z } from "zod";
import { isUnsafeObjectKey } from "@flow-state-dev/core/helpers";

/** The keyword the mark is kept under, in a zod definition and in JSON Schema. */
const TRUSTED_ONLY_MARK = "x-fsd-trustedOnly";

/** What this module reads of a zod schema: its definition, by shape. */
type DefShaped = { _def?: Record<string, unknown>; constructor: new (def: Record<string, unknown>) => unknown };

/**
 * Mark `schema` as a field the host acts on with authority: never read from an
 * untrusted folder, where `kitSettings.read` keeps the user file's value or the
 * default. Returns a copy; the schema passed in is left unmarked, so a schema
 * shared by two fields marks only the one wrapped.
 *
 * @example
 *   config: z.object({ model: z.string().optional(), setup: trustedOnly(z.string()).optional() })
 */
export function trustedOnly<S extends z.ZodTypeAny>(schema: S): S {
  const shaped = schema as unknown as DefShaped;
  return new shaped.constructor({ ...shaped._def, [TRUSTED_ONLY_MARK]: true }) as S;
}

/** The wrappers a mark can sit under: `.optional()`, `.nullable()`, `.default()`, `.refine()` and the like. */
function inner(def: Record<string, unknown>): unknown {
  switch (def.typeName) {
    case "ZodOptional":
    case "ZodNullable":
    case "ZodDefault":
    case "ZodCatch":
    case "ZodReadonly":
      return def.innerType;
    case "ZodEffects":
      return def.schema;
    case "ZodBranded":
      return def.type;
    case "ZodPipeline":
      return def.in;
    default:
      return undefined;
  }
}

function defOf(schema: unknown): Record<string, unknown> | undefined {
  const def = (schema as { _def?: unknown } | null | undefined)?._def;
  return typeof def === "object" && def !== null ? (def as Record<string, unknown>) : undefined;
}

/** Whether `schema`, or a schema it wraps, carries the `trustedOnly` mark. */
export function isTrustedOnly(schema: unknown): boolean {
  for (let def = defOf(schema); def !== undefined; def = defOf(inner(def))) {
    if (def[TRUSTED_ONLY_MARK] === true) return true;
  }
  return false;
}

/** The object shape `schema` is, under its wrappers, or `undefined` when it isn't an object. */
function objectShape(schema: unknown): Record<string, unknown> | undefined {
  for (let def = defOf(schema); def !== undefined; def = defOf(inner(def))) {
    if (def.typeName === "ZodObject" && typeof def.shape === "function") return (def.shape as () => Record<string, unknown>)();
  }
  return undefined;
}

/**
 * `value` without any field `schema` marks `trustedOnly`, at any depth of
 * nested objects; `undefined` when `schema` itself is marked. What an untrusted
 * folder's settings are read as, and a trusted one's whose `trustedOnly`
 * values changed since the grant.
 */
export function withoutTrustedOnly(schema: unknown, value: unknown): unknown {
  if (isTrustedOnly(schema)) return undefined;
  const shape = objectShape(schema);
  if (shape === undefined || typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const kept: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    // `kept.__proto__ = …` would set the prototype, and a schema would read the inherited value.
    if (isUnsafeObjectKey(key)) continue;
    const fieldSchema = shape[key];
    const next = fieldSchema === undefined ? field : withoutTrustedOnly(fieldSchema, field);
    if (next !== undefined) kept[key] = next;
  }
  return kept;
}

/**
 * Every value `schema` marks `trustedOnly` in `value`, by its dotted path in
 * `settings.json` (`path` is where `value` sits): what an operator confirms
 * when they grant a folder trust. An unset field is left out.
 */
export function trustedOnlyValues(schema: unknown, value: unknown, path: readonly string[] = []): Record<string, unknown> {
  if (value === undefined) return {};
  if (isTrustedOnly(schema)) return { [path.join(".")]: value };
  const shape = objectShape(schema);
  if (shape === undefined || typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const found: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (isUnsafeObjectKey(key) || shape[key] === undefined) continue;
    Object.assign(found, trustedOnlyValues(shape[key], field, [...path, key]));
  }
  return found;
}
