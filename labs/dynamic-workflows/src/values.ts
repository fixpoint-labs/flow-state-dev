/**
 * The runtime half of the config language: resolve a mapping against the values in scope, and test a
 * condition. Compiled sequencers, emitted source and the resource runner all call these, so a config
 * means the same thing whichever way it runs.
 */
import type { Condition, Mapping } from "./spec";

/** What refs can see while a step runs. */
export interface Scope {
  /** `$`: the current value. */
  value: unknown;
  /** `$input`: the workflow's input. */
  input: unknown;
  /** `$steps`: outputs saved with `as`. */
  steps: Record<string, unknown>;
}

const isRef = (s: string) => s === "$" || s.startsWith("$.") || /^\$(input|steps)(\.|$)/.test(s);

/** Read a ref. A missing path reads as `undefined`, which a block's input schema then refuses. */
export function readRef(ref: string, scope: Scope): unknown {
  if (!isRef(ref)) throw new Error(`"${ref}" is not a ref`);
  const [head, ...path] = ref.split(".");
  let at: unknown = head === "$" ? scope.value : head === "$input" ? scope.input : scope.steps;
  for (const key of path) {
    if (key === "") continue; // "$." reads the whole value
    at = at !== null && typeof at === "object" ? (at as Record<string, unknown>)[key] : undefined;
  }
  return at;
}

/** Resolve a mapping into a value. */
export function resolve(mapping: Mapping | undefined, scope: Scope): unknown {
  if (mapping === undefined) return scope.value;
  if (typeof mapping === "string") return isRef(mapping) ? readRef(mapping, scope) : mapping;
  if (Array.isArray(mapping)) return mapping.map((m) => resolve(m, scope));
  if (mapping !== null && typeof mapping === "object") return Object.fromEntries(Object.entries(mapping).map(([k, m]) => [k, resolve(m, scope)]));
  return mapping;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Test a condition. */
export function test(condition: Condition, scope: Scope): boolean {
  if ("all" in condition) return condition.all.every((c) => test(c, scope));
  if ("any" in condition) return condition.any.some((c) => test(c, scope));
  if ("not" in condition) return !test(condition.not, scope);
  const v = readRef(condition.ref, scope);
  if ("eq" in condition) return same(v, condition.eq);
  if ("ne" in condition) return !same(v, condition.ne);
  if ("in" in condition) return condition.in.some((x) => same(v, x));
  if ("exists" in condition) return (v !== undefined && v !== null) === condition.exists;
  if ("gt" in condition) return typeof v === "number" && v > condition.gt;
  return typeof v === "number" && v < condition.lt;
}

/** Every ref a mapping reads, for checking `$steps` names at compile time. */
export function refsInMapping(m: Mapping | undefined): string[] {
  if (typeof m === "string") return isRef(m) ? [m] : [];
  if (Array.isArray(m)) return m.flatMap(refsInMapping);
  if (m !== null && typeof m === "object") return Object.values(m).flatMap(refsInMapping);
  return [];
}

/** Every ref a condition reads. */
export function refsInCondition(c: Condition): string[] {
  if ("all" in c) return c.all.flatMap(refsInCondition);
  if ("any" in c) return c.any.flatMap(refsInCondition);
  if ("not" in c) return refsInCondition(c.not);
  return [c.ref];
}
