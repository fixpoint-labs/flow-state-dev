// FIX-1331.
/**
 * Checking a block's declared flow-config requirement against a concrete bag.
 *
 * Lives here rather than in `flow/defineFlow.ts` for one reason: the check has
 * two callers on opposite sides of an existing import edge. `defineFlow` runs
 * it at each mint over the blocks its walk can see; `generator`'s tool
 * resolution runs it over the blocks a function-valued `tools` slot returns,
 * which that walk cannot see. `defineFlow` already imports `generator`, so the
 * shared predicate cannot live in either without a cycle.
 */
import type { ZodError, ZodTypeAny } from "zod";
import { deepEqual, isPlainObject } from "@flow-state-dev/contracts/helpers/deep-equal";

/** One block's declared requirement on the flow's config bag. */
export type FlowConfigRequirement = {
  /** The block that declared it — named in every refusal below. */
  blockName: string;
  /** The block's `flowConfigSchema`. */
  schema: ZodTypeAny;
};

/** Why a bag and a block's declaration do not fit. */
export type FlowConfigMismatch =
  /** The bag does not satisfy the schema at all. */
  | { kind: "unsatisfied"; requirement: FlowConfigRequirement; error: ZodError }
  /**
   * The schema parses, but its output differs from the bag — a `.default()`
   * or a `.transform()` on a requirement. The block would read a value the bag
   * does not hold, through a type that says otherwise.
   */
  | {
      kind: "contributes";
      requirement: FlowConfigRequirement;
      /** The paths as the message names them. */
      keys: string[];
      /** The same paths as segments; `[]` is the whole bag. */
      paths: (string | number)[][];
    };

/** A path in a config bag, as segments. `[]` is the whole bag. */
export type FlowConfigPath = readonly (string | number)[];

/**
 * One reason a config bag was refused, as data: what the refusal's message
 * renders, path by path, so a caller can read it without parsing the message.
 */
export type FlowConfigIssue = {
  /** Where in the bag. `[]` is the whole bag. */
  path: FlowConfigPath;
  /**
   * Zod's issue code (`"unrecognized_keys"` names one undeclared key, at its
   * own path), or the framework's: `"no_config_schema"` (the flow declares
   * none) and `"block_contributes"` (a block's `flowConfigSchema` would change
   * the bag at this path).
   */
  code: string;
  /** The issue's own message. */
  message: string;
};

/**
 * What a refused config bag throws: the same message as before, plus the
 * issues as data. Its `name` stays `"Error"`, so nothing that reads the error
 * as text sees a difference.
 */
export class FlowConfigRefusalError extends Error {
  /** Every reason the bag was refused. Never empty. */
  readonly issues: readonly FlowConfigIssue[];

  constructor(message: string, issues: readonly FlowConfigIssue[]) {
    super(message);
    this.issues = issues;
  }
}

/** A Zod failure as issues, one per undeclared key. */
export function flowConfigIssuesOf(error: ZodError): FlowConfigIssue[] {
  return error.issues.flatMap((issue): FlowConfigIssue[] => {
    if (issue.code === "unrecognized_keys") {
      const keys = (issue as unknown as { keys: string[] }).keys;
      return keys.map((key) => ({
        path: [...issue.path, key],
        code: issue.code,
        message: `"${key}" is not a declared setting`
      }));
    }
    return [{ path: [...issue.path], code: issue.code, message: issue.message }];
  });
}

/** A mismatch as issues. */
export function flowConfigMismatchIssues(mismatch: FlowConfigMismatch): FlowConfigIssue[] {
  if (mismatch.kind === "unsatisfied") return flowConfigIssuesOf(mismatch.error);
  return mismatch.paths.map((path) => ({
    path,
    code: "block_contributes",
    message: `block "${mismatch.requirement.blockName}" declares a flowConfigSchema that would change the bag here`
  }));
}

/**
 * The first requirement the bag does not fit, or `undefined`.
 *
 * Two distinct failures, in the order they matter:
 *
 * 1. **Unsatisfied** — `safeParse` fails. A parse of the real value rather
 *    than a comparison of two schemas, so it is exact: refinements run, unions
 *    resolve, nested objects are checked to the bottom, and the flow's own
 *    defaults have already been applied.
 *
 * 2. **Contributes** — `safeParse` succeeds but its OUTPUT differs from the
 *    bag. A block declares what it NEEDS of a flow, not what it adds: the bag
 *    is one frozen object every block reads, so honouring a block-side default
 *    would show every other block a setting the definition never declared.
 *    Discarding it silently is worse still — the block's own type would then
 *    promise a value the bag does not hold. So it is refused, and a default
 *    belongs on the flow's `configSchema` where it is declared once.
 */
export function findFlowConfigMismatch(
  bag: Record<string, unknown>,
  requirements: readonly FlowConfigRequirement[]
): FlowConfigMismatch | undefined {
  for (const requirement of requirements) {
    const result = requirement.schema.safeParse(bag);
    if (!result.success) {
      return { kind: "unsatisfied", requirement, error: result.error };
    }
    const parsed = result.data as Record<string, unknown>;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      // A top-level `.transform()` on a requirement: the block would read
      // something the bag is not. Same failure as a default, reported against
      // the whole declaration rather than a key.
      return { kind: "contributes", requirement, keys: ["<the whole bag>"], paths: [[]] };
    }
    // The requirement schema is not closed, so its output is normally a subset
    // of the bag — at every level. A path the parse HOLDS that the bag does not
    // is the schema contributing rather than reading.
    const contributed = contributedPaths(parsed, bag, []);
    if (contributed.length > 0) {
      return { kind: "contributes", requirement, keys: contributed.map(renderPath), paths: contributed };
    }
  }
  return undefined;
}

/**
 * Every path where the parsed output holds something the bag does not.
 *
 * The subtlety this exists for: **Zod strips unknown keys at every level, not
 * just the top.** A requirement naming one setting inside a nested object
 * parses to a nested object SMALLER than the bag's, and comparing those two
 * objects whole reads that narrowing as a contribution — refusing a block that
 * is doing exactly what `flowConfigSchema` is for. So the comparison descends
 * instead: through plain objects, and element-wise through same-length arrays
 * (Zod strips inside `z.array(z.object(...))` too).
 *
 * What it still catches, at any depth, is the failure the rule is about: a key
 * the bag does not have, or a different value at a key it does. A `.default()`
 * three levels down is refused exactly like one at the top.
 *
 * **The accepted gap: a nested transform that REMOVES a key is not refused.**
 * Descending means a key the bag holds and the parse does not is read as the
 * requirement declaring narrowly, and a `.transform()` that drops a key is
 * indistinguishable from that by output alone — telling them apart needs the
 * schema, which is the schema-to-schema comparison this design rejected. It is
 * the safe direction of the two: such a block's type UNDERSTATES the bag, so it
 * reads a real value through a narrower type, where a `.default()` would read
 * `undefined` through a type promising otherwise. A transform at the TOP level
 * is still refused, by the non-object check above.
 */
function contributedPaths(
  parsed: unknown,
  held: unknown,
  at: (string | number)[]
): (string | number)[][] {
  if (isPlainObject(parsed) && isPlainObject(held)) {
    const paths: (string | number)[][] = [];
    for (const key of Object.keys(parsed)) {
      const path = [...at, key];
      if (!Object.hasOwn(held, key)) {
        paths.push(path);
        continue;
      }
      paths.push(...contributedPaths(parsed[key], held[key], path));
    }
    return paths;
  }
  if (Array.isArray(parsed) && Array.isArray(held) && parsed.length === held.length) {
    const paths: (string | number)[][] = [];
    for (let i = 0; i < parsed.length; i++) {
      paths.push(...contributedPaths(parsed[i], held[i], [...at, i]));
    }
    return paths;
  }
  return deepEqual(parsed, held) ? [] : [at];
}

/** A path as the messages name it: `a.b[0].c`. */
function renderPath(path: readonly (string | number)[]): string {
  return path
    .map((segment, i) => (typeof segment === "number" ? `[${segment}]` : i === 0 ? segment : `.${segment}`))
    .join("");
}

/** Render a Zod failure so the offending key is in the message, not just a path. */
export function describeFlowConfigIssues(error: ZodError): string {
  return error.issues
    .map((issue) => {
      if (issue.code === "unrecognized_keys") {
        const keys = (issue as unknown as { keys: string[] }).keys;
        const named = keys.map((key) => `"${key}"`).join(", ");
        // The path matters once a nested object is closed with `.strict()`:
        // "retrys" alone does not say which setting it was meant to be inside.
        return issue.path.length > 0
          ? `${named} is not a declared setting of "${issue.path.join(".")}"`
          : `${named} is not a declared setting`;
      }
      const at = issue.path.length > 0 ? `"${issue.path.join(".")}": ` : "";
      return `${at}${issue.message}`;
    })
    .join("; ");
}

/**
 * The refusal text for one mismatch, given who is asking. `where` names the
 * flow and, at a mint, the instance — so the message points at the copy that
 * cannot run rather than at the definition.
 */
export function describeFlowConfigMismatch(where: string, mismatch: FlowConfigMismatch): string {
  if (mismatch.kind === "unsatisfied") {
    return (
      `${where} has a config bag that block "${mismatch.requirement.blockName}" cannot read: ` +
      `${describeFlowConfigIssues(mismatch.error)}. That block declares \`flowConfigSchema\`; the ` +
      `flow's configSchema must produce a bag that satisfies it, and this copy's does not.`
    );
  }
  const keys = mismatch.keys.map((key) => `"${key}"`).join(", ");
  return (
    `${where}: block "${mismatch.requirement.blockName}" declares a flowConfigSchema that would ` +
    `change the bag at ${keys} — a default, a transform, or a coercion. A block declares what it ` +
    `NEEDS of the flow that installs it, not what it contributes: the bag is one frozen object every ` +
    `block reads, so a value only this block's schema produces would either be invisible to it at run ` +
    `time or visible to blocks the definition never declared it for. Move the default onto the flow's ` +
    `configSchema, and declare the bare requirement here.`
  );
}
