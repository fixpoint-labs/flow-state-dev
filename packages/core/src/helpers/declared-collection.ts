/**
 * A collection the running block declared, read by its accessor: the one
 * place a declared collection is read by name, with the error a missing
 * declaration throws, naming what installs it.
 */
import type { JsonObject, ResourceCollectionRef } from "@flow-state-dev/core/types";

/** The error a missing declaration throws: which collection, and what installs it. */
export type MissingCollection = (accessor: string) => string;

/**
 * The collection a block declared under `accessor`, typed by the caller, or a
 * loud error saying what installs it (`missing`). The registry is keyed by
 * the block's own declarations, so a name chosen at run time is read as
 * `unknown` and typed here.
 *
 * @param method A method the declaration must have to count: one without it
 *   reads as missing. Unnamed, anything declared counts.
 */
export function collectionAt<TState extends JsonObject = JsonObject>(
  ctx: { readonly resources?: unknown },
  accessor: string,
  missing: MissingCollection,
  method?: string
): ResourceCollectionRef<TState> {
  const ref = (ctx.resources as Record<string, unknown> | undefined)?.[accessor];
  const declared =
    method === undefined
      ? ref !== undefined
      : typeof ref === "object" && ref !== null && typeof (ref as Record<string, unknown>)[method] === "function";
  if (!declared) throw new Error(missing(accessor));
  return ref as ResourceCollectionRef<TState>;
}
