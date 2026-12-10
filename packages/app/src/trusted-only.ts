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
import {
  getZodArrayElement,
  getZodInputInnerType,
  getZodIntersectionSides,
  getZodObjectShape,
  getZodRecordValueType,
  getZodTupleItems,
  getZodTypeName,
  getZodUnionOptions,
  isUnsafeObjectKey,
} from "@flow-state-dev/core/helpers";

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

/** Whether `schema`, or a schema it wraps (`.optional()`, `.default()`, `.refine()`, `.brand()`, `.pipe()` …), carries the mark. */
export function isTrustedOnly(schema: unknown): boolean {
  return unwrapped(schema).marked;
}

/** `schema` under its wrappers (brand and pipe input included), and whether any layer on the way is marked. */
function unwrapped(schema: unknown): { core: z.ZodTypeAny | undefined; marked: boolean } {
  const seen = new Set<unknown>();
  let at: unknown = schema;
  for (;;) {
    if (typeof at !== "object" || at === null || seen.has(at)) return { core: undefined, marked: false };
    seen.add(at);
    if ((at as DefShaped)._def?.[TRUSTED_ONLY_MARK] === true) return { core: at as z.ZodTypeAny, marked: true };
    const inner = getZodInputInnerType(at as z.ZodTypeAny);
    if (inner === undefined) return { core: at as z.ZodTypeAny, marked: false };
    at = inner;
  }
}

/** The schemas a value of a container kind holds its parts in: an array's element, a tuple's items, a record's values, a union's or an intersection's variants. */
function partsOf(core: z.ZodTypeAny): readonly z.ZodTypeAny[] {
  const element = getZodArrayElement(core) ?? getZodRecordValueType(core);
  if (element !== undefined) return [element];
  return getZodTupleItems(core) ?? getZodUnionOptions(core) ?? getZodIntersectionSides(core) ?? [];
}

/**
 * Whether a value of `schema` can hold a `trustedOnly` value anywhere: marked
 * itself, or holding a marked field, element, item, record value or variant.
 * A `z.lazy` counts, since what it holds can't be read without building it.
 */
function holdsTrustedOnly(schema: unknown, seen: Set<unknown> = new Set()): boolean {
  const { core, marked } = unwrapped(schema);
  if (marked) return true;
  if (core === undefined || seen.has(core)) return false;
  seen.add(core);
  if (getZodTypeName(core) === "ZodLazy") return true;
  const shape = getZodObjectShape(core);
  const parts = shape === undefined ? partsOf(core) : Object.values(shape);
  return parts.some((part) => holdsTrustedOnly(part, seen));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `value` without any `trustedOnly` value `schema` marks: what an untrusted
 * folder's settings are read as, and a trusted one's whose confirmation for
 * this kit doesn't hold. An object keeps its other fields, and a record its
 * other entries. An array or tuple with a marked element or item is dropped
 * whole, since removing one would change what the rest mean. A union or an
 * intersection with a marked variant, and a lazy, are dropped whole: which
 * variant a value took isn't read.
 */
export function withoutTrustedOnly(schema: unknown, value: unknown): unknown {
  const { core, marked } = unwrapped(schema);
  if (marked) return undefined;
  if (core === undefined || value === undefined) return value;
  const kind = getZodTypeName(core);
  if (kind === "ZodLazy") return undefined;
  const shape = getZodObjectShape(core);
  if (shape !== undefined) {
    if (!isPlainObject(value)) return value;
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
  const element = getZodArrayElement(core);
  const items = getZodTupleItems(core);
  if (element !== undefined || items !== undefined) {
    if (!Array.isArray(value)) return value;
    const next = value.map((part, i) => withoutTrustedOnly(element ?? items![i], part));
    return next.some((part, i) => part === undefined && value[i] !== undefined) ? undefined : next;
  }
  const recordValue = getZodRecordValueType(core);
  if (recordValue !== undefined) {
    if (!isPlainObject(value)) return value;
    const kept: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (isUnsafeObjectKey(key)) continue;
      const next = withoutTrustedOnly(recordValue, entry);
      if (next !== undefined) kept[key] = next;
    }
    return kept;
  }
  return holdsTrustedOnly(core) ? undefined : value;
}

/**
 * Every `trustedOnly` value `schema` marks in `value`, by its dotted path in
 * `settings.json` (`path` is where `value` sits): what an operator confirms
 * when they grant a folder trust. An object's fields and a record's entries
 * are read one by one; an array, tuple, union, intersection or lazy that can
 * hold one counts whole. An unset field is left out.
 */
export function trustedOnlyValues(schema: unknown, value: unknown, path: readonly string[] = []): Record<string, unknown> {
  if (value === undefined) return {};
  const { core, marked } = unwrapped(schema);
  if (marked) return { [path.join(".")]: value };
  if (core === undefined) return {};
  const shape = getZodObjectShape(core);
  const recordValue = getZodRecordValueType(core);
  if (shape !== undefined || recordValue !== undefined) {
    if (!isPlainObject(value)) return {};
    const found: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      const fieldSchema = shape === undefined ? recordValue : shape[key];
      if (isUnsafeObjectKey(key) || fieldSchema === undefined) continue;
      Object.assign(found, trustedOnlyValues(fieldSchema, field, [...path, key]));
    }
    return found;
  }
  return holdsTrustedOnly(core) ? { [path.join(".")]: value } : {};
}
