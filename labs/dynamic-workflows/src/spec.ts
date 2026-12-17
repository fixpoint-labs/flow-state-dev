/**
 * A workflow as plain JSON config: the shape a person, a tool or a model writes, and the shape a
 * resource stores. It names blocks by their key in a catalog, never as code, so a stored config can
 * only run blocks the host put in the catalog.
 *
 * A step is one of five things:
 *  - `{ block, input?, as? }`         run a catalog block; `input` maps values into it (default: the current value)
 *  - `{ if, then, else? }`            run `then` when the condition holds, else `else` (or pass the value on)
 *  - `{ parallel: { key: steps } }`   run each branch on the current value; the output is `{ key: last value }`
 *  - `{ forEach, do }`                run `do` once per item of the array `forEach` points at; output is the array of results
 *  - `{ loop: { until, max }, do }`   run `do`, then again while `until` is false, at most `max` times
 *
 * Values are passed by refs, strings that start with `$`:
 *  - `$` / `$.a.b`        the current value (the previous step's output)
 *  - `$input` / `$input.a` the workflow's input
 *  - `$steps.name.a`      the output of the step saved `as: "name"`
 * Any other string, number, boolean or null is a literal. Objects and arrays map field by field.
 */
import { z } from "zod";

/** A value mapping: a ref, a literal, or an object/array of mappings. */
export type Mapping = string | number | boolean | null | Mapping[] | { [key: string]: Mapping };
export const mappingSchema: z.ZodType<Mapping> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(mappingSchema), z.record(mappingSchema)])
);

/** A condition over refs. Comparisons take a ref on the left and a literal on the right. */
export type Condition =
  | { ref: string; eq: unknown }
  | { ref: string; ne: unknown }
  | { ref: string; in: unknown[] }
  | { ref: string; exists: boolean }
  | { ref: string; gt: number }
  | { ref: string; lt: number }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };
const ref = z.string().startsWith("$");
export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ ref, eq: z.unknown() }).strict(),
    z.object({ ref, ne: z.unknown() }).strict(),
    z.object({ ref, in: z.array(z.unknown()) }).strict(),
    z.object({ ref, exists: z.boolean() }).strict(),
    z.object({ ref, gt: z.number() }).strict(),
    z.object({ ref, lt: z.number() }).strict(),
    z.object({ all: z.array(conditionSchema) }).strict(),
    z.object({ any: z.array(conditionSchema) }).strict(),
    z.object({ not: conditionSchema }).strict()
  ]) as z.ZodType<Condition>
);

/** A step name a later step reads by `$steps.<name>`. */
const stepName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "a step name is an identifier");

export type Step =
  | { block: string; input?: Mapping; as?: string }
  | { if: Condition; then: Step[]; else?: Step[]; as?: string }
  | { parallel: Record<string, Step[]>; as?: string }
  | { forEach: string; do: Step[]; as?: string }
  | { loop: { until: Condition; max: number }; do: Step[]; as?: string };
export const stepSchema: z.ZodType<Step> = z.lazy(() =>
  z.union([
    z.object({ block: z.string().min(1), input: mappingSchema.optional(), as: stepName.optional() }).strict(),
    z.object({ if: conditionSchema, then: z.array(stepSchema).min(1), else: z.array(stepSchema).min(1).optional(), as: stepName.optional() }).strict(),
    z.object({ parallel: z.record(stepName, z.array(stepSchema).min(1)), as: stepName.optional() }).strict(),
    z.object({ forEach: ref, do: z.array(stepSchema).min(1), as: stepName.optional() }).strict(),
    z.object({ loop: z.object({ until: conditionSchema, max: z.number().int().min(1) }).strict(), do: z.array(stepSchema).min(1), as: stepName.optional() }).strict()
  ]) as z.ZodType<Step>
);

export const workflowSpecSchema = z
  .object({
    /** Becomes the sequencer's name. */
    name: z.string().regex(/^[a-z][a-z0-9-]*$/, "a workflow name is kebab-case"),
    description: z.string().optional(),
    steps: z.array(stepSchema).min(1),
    /** What the workflow returns. Default: the last step's output. */
    output: mappingSchema.optional()
  })
  .strict();
export type WorkflowSpec = z.infer<typeof workflowSpecSchema>;
