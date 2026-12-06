/**
 * Scope state defaults on load: the read-path step that makes `ctx.session`,
 * `ctx.user` and `ctx.org` `.state` hold what `z.infer` of the flow's scope
 * `stateSchema` promises, a default for every defaulted field the stored
 * record lacks.
 *
 * The schema a read fills from is {@link scopeStateSchema}: the flow's own
 * `stateSchema` merged at `defineFlow` with what its blocks and capabilities
 * declare, so a field only a block declares reads its default too. Every read
 * of stored scope state takes its schema from there.
 *
 * Defaults are filled in, nothing else changes. A user or org record is one
 * blob shared by every flow registered on the server, so keys this flow does
 * not declare, and keys inside a declared object another flow's compatible
 * schema extends, are kept as stored. A strip-mode parse would delete them on
 * the next save. Values already present are kept as stored too: a transform
 * or coercion in the schema does not rewrite them on read.
 *
 * A filled value never comes from a parse's output. The fill walks the
 * declared schemas themselves: `z.object` by key, `z.array` by element and
 * `z.record` by value, through `.optional()`, `.nullable()`, `.readonly()` and
 * `.default()`, where a `.default()` supplies its declared value. A transform
 * (or refine) fills only through its input schema, so it can never reorder,
 * swap or resize what lands in the record. Any other composition (a union,
 * discriminated union, intersection, lazy, pipe or catch) is left as stored:
 * defaults inside it may stay unfilled, but it is never given a wrong value.
 *
 * A top-level field whose present value fails its schema is abandoned: it
 * reads as if the record never held it, so it takes the field's static
 * default, or no value when it has none. Inside a declared object only the
 * failing children are abandoned, so their siblings and another flow's keys
 * stay; a refined object, and any other value, goes whole. A record older than the schema is
 * not migrated or tolerated, and the next full-record write drops what it
 * held. Only the field goes, never the whole record: an absent required field
 * is already a state a run reads (a session created half-filled on purpose),
 * and refusing the record would lose its siblings and another flow's keys. A
 * field that can't be parsed without running a factory can't be shown to
 * fail, and is read as stored.
 *
 * Cost: each top-level field is parsed on every read of a stored record (the
 * load, and the record a write or a conflict hands back), so a schema's
 * transforms, refinements and default factories run on each read.
 */
import type { ZodTypeAny } from "zod";
import type { FlowInstance, JsonObject } from "@flow-state-dev/core/types";
import {
  containsZodLazy,
  dynamicDefaultFactories,
  getZodDeclaredDefault,
  getZodInnerType,
  getZodObjectShape,
  getZodTypeName,
  isZodObject
} from "@flow-state-dev/core/helpers";
import { isJsonObject } from "../utils/json-helpers";

/**
 * The schema `scope`'s reads fill defaults from, and its readonly fields are
 * read off: the flow's merged one, which
 * `defineFlow` builds from the flow's own `stateSchema` and every declaration
 * its reachable blocks and their capabilities make. An instance built without
 * `defineFlow` carries none, and reads its own `stateSchema`.
 */
export function scopeStateSchema(
  flow: Pick<FlowInstance, "scopeStateSchemas"> & Partial<Pick<FlowInstance, "session" | "user" | "org">>,
  scope: "session" | "user" | "org"
): ZodTypeAny | undefined {
  if (flow.scopeStateSchemas !== undefined) return flow.scopeStateSchemas[scope];
  return (flow[scope] as { stateSchema?: ZodTypeAny } | undefined)?.stateSchema;
}

/**
 * Return `state` with the defaults of `schema` filled in where `state` has no
 * value. Each top-level field is checked on its own: a present value that
 * fails its schema (a record older than the schema) is replaced by the field's
 * static default, or dropped when it has none, and an absent one that fails (a
 * session created half-filled on purpose) stays absent. Neither stops its
 * siblings getting theirs. Returns `state` itself when nothing changed.
 */
export function applyScopeStateDefaults(
  schema: ZodTypeAny | undefined,
  state: unknown
): JsonObject {
  const stored: JsonObject = isJsonObject(state) ? state : {};
  if (schema === undefined) return stored;

  const shape = shapeUnder(schema, WRAPPERS);
  if (shape === undefined) {
    return checkWithoutFactories(schema, stored) === "fits" ? (fillDefaults(schema, stored) as JsonObject) : stored;
  }

  let out: JsonObject | undefined;
  for (const [key, field] of Object.entries(shape)) {
    const current = stored[key];
    const check = checkWithoutFactories(field, current);
    if (check === "unchecked") continue;
    if (check === "fails") {
      if (current === undefined) continue;
      const kept = fillDefaults(field, abandonFailing(field, current));
      out ??= { ...stored };
      if (kept === undefined) delete out[key];
      else out[key] = kept as JsonObject[string];
      continue;
    }
    const filled = fillDefaults(field, current);
    if (filled === current || filled === undefined) continue;
    out ??= { ...stored };
    out[key] = filled as JsonObject[string];
  }
  return out ?? stored;
}

/**
 * Whether `value` fits `schema`, checked without running a default factory.
 *
 * A parse runs every default it reaches, so a schema that declares an
 * author's factory anywhere, or holds a `z.lazy` (whose contents can't be
 * read), is never parsed: `"unchecked"`, and the field is left exactly as
 * stored, static defaults inside it included. Any other schema is parsed; a
 * refinement that throws on stored junk means it `"fails"`.
 */
function checkWithoutFactories(schema: ZodTypeAny, value: unknown): "fits" | "fails" | "unchecked" {
  if (dynamicDefaultFactories(schema).size > 0 || containsZodLazy(schema)) return "unchecked";
  try {
    return schema.safeParse(value).success ? "fits" : "fails";
  } catch {
    return "fails";
  }
}

/**
 * `value`, which fails `schema`, with what fails abandoned: read as if never
 * stored. Inside a declared object (not a refined one) only the failing
 * children go, each to its own static default or to no value, and its valid
 * siblings and undeclared keys stay, as at the top level. A child left
 * missing is not checked again. Inside a declared array only the failing
 * elements go, whole, so a stored list is never read as unset, unless what
 * survives breaks the array's own rules, when the array goes whole. Any other
 * failing value goes whole: `undefined`, for the caller to fill.
 */
function abandonFailing(schema: ZodTypeAny, value: unknown): unknown {
  const element = elementUnder(schema);
  if (element !== undefined && Array.isArray(value)) {
    const kept = value.filter((item) => checkWithoutFactories(element, item) !== "fails");
    // No element failed, or what survives breaks the array's own rules (a length
    // rule): it goes whole.
    return kept.length < value.length && checkWithoutFactories(schema, kept) !== "fails" ? kept : undefined;
  }
  const shape = shapeUnder(schema, PLAIN_WRAPPERS);
  if (shape === undefined || !isJsonObject(value)) return undefined;
  let out: JsonObject | undefined;
  for (const [key, child] of Object.entries(shape)) {
    const current = value[key];
    if (current === undefined || checkWithoutFactories(child, current) !== "fails") continue;
    const kept = fillDefaults(child, abandonFailing(child, current));
    out ??= { ...value };
    if (kept === undefined) delete out[key];
    else out[key] = kept as JsonObject[string];
  }
  // No child failed, so the object itself does (an unknown key in a strict one).
  return out;
}

/** Wrappers the fill reads through to their inner schema (a transform's: its input). */
const WRAPPERS = new Set(["ZodOptional", "ZodNullable", "ZodReadonly", "ZodDefault", "ZodEffects"]);

/** The wrappers that never fail a value their inner schema accepts: no refinement or transform. */
const PLAIN_WRAPPERS = new Set(["ZodOptional", "ZodNullable", "ZodReadonly", "ZodDefault"]);

/** The shape of the `z.object` under `schema`'s `wrappers`, or `undefined` when there is none. */
function shapeUnder(schema: ZodTypeAny, wrappers: ReadonlySet<string>): Record<string, ZodTypeAny> | undefined {
  const seen = new Set<ZodTypeAny>();
  for (let s: ZodTypeAny | undefined = schema; s !== undefined && !seen.has(s); s = getZodInnerType(s)) {
    seen.add(s);
    if (isZodObject(s)) return getZodObjectShape(s);
    if (!wrappers.has(getZodTypeName(s) ?? "")) return undefined;
  }
  return undefined;
}

/** The element schema of the `z.array` under `schema`'s plain wrappers, or `undefined` when there is none. */
function elementUnder(schema: ZodTypeAny): ZodTypeAny | undefined {
  const seen = new Set<ZodTypeAny>();
  for (let s: ZodTypeAny | undefined = schema; s !== undefined && !seen.has(s); s = getZodInnerType(s)) {
    seen.add(s);
    const name = getZodTypeName(s) ?? "";
    if (name === "ZodArray") return defChild(s, "type");
    if (!PLAIN_WRAPPERS.has(name)) return undefined;
  }
  return undefined;
}

/**
 * The value a `.default()` fills with on a read: its static value, or
 * `undefined` for an author's factory. A read never runs a factory: only a
 * new session's birth does, by parsing the flow's own schema, so one stored
 * record always reads one value.
 */
function staticDefault(schema: ZodTypeAny): { value: unknown } | undefined {
  const declared = getZodDeclaredDefault(schema);
  return declared?.kind === "static" ? { value: declared.value() } : undefined;
}

/** A child schema read off `_def` (an array's element, a record's value type). */
function defChild(schema: ZodTypeAny, key: "type" | "valueType"): ZodTypeAny | undefined {
  return (schema as { _def?: Record<string, ZodTypeAny | undefined> })._def?.[key];
}

/** `out` copy-on-write: the edited copy if any entry changed, else `stored` itself. */
function fillEntries<T extends unknown[] | Record<string, unknown>>(
  stored: T,
  entries: Array<[string | number, ZodTypeAny | undefined]>
): T {
  let out: T | undefined;
  for (const [key, schema] of entries) {
    const value = (stored as Record<string | number, unknown>)[key];
    if (schema === undefined) continue;
    const filled = fillDefaults(schema, value);
    if (filled === value || filled === undefined) continue;
    out ??= (Array.isArray(stored) ? [...stored] : { ...stored }) as T;
    (out as Record<string | number, unknown>)[key] = filled;
  }
  return out ?? stored;
}

/**
 * `stored` with the declared defaults of `schema` filled in wherever it has no
 * value, walking the schema and never a parse result. Returns `stored` itself
 * when nothing was missing, so callers can tell a no-op by identity.
 */
function fillDefaults(schema: ZodTypeAny, stored: unknown): unknown {
  switch (getZodTypeName(schema)) {
    case "ZodDefault": {
      const inner = getZodInnerType(schema);
      if (stored === undefined) {
        // A factory default stays unfilled on a read: only birth runs it.
        const fill = staticDefault(schema);
        if (fill === undefined) return stored;
        return inner === undefined ? fill.value : fillDefaults(inner, fill.value);
      }
      return inner === undefined ? stored : fillDefaults(inner, stored);
    }
    case "ZodOptional":
    case "ZodNullable":
    case "ZodReadonly":
    case "ZodEffects": {
      const name = getZodTypeName(schema);
      if ((name === "ZodOptional" && stored === undefined) || (name === "ZodNullable" && stored === null)) {
        return stored;
      }
      const inner = getZodInnerType(schema);
      return inner === undefined ? stored : fillDefaults(inner, stored);
    }
    case "ZodObject":
      if (!isJsonObject(stored)) return stored;
      return fillEntries(stored, Object.entries(getZodObjectShape(schema) ?? {}));
    case "ZodArray": {
      if (!Array.isArray(stored)) return stored;
      const element = defChild(schema, "type");
      return fillEntries(stored, stored.map((_, i): [number, ZodTypeAny | undefined] => [i, element]));
    }
    case "ZodRecord": {
      if (!isJsonObject(stored)) return stored;
      const valueType = defChild(schema, "valueType");
      return fillEntries(stored, Object.keys(stored).map((k): [string, ZodTypeAny | undefined] => [k, valueType]));
    }
    default:
      return stored;
  }
}
