// FIX-3520.
/**
 * The model an app runs each harness's tasks on when a task names none
 * (`harnesses({ models })`): a default, and one each for the tasks filed as
 * `simple` and as `complex`.
 *
 * Each is a task's model that its filer didn't name ({@link chosenModel}), so
 * it is checked at the first claim as a named one is (`checkTaskModel`): one
 * the harness doesn't list never runs.
 */
import type { HarnessModel } from "@flow-state-dev/core/harness";
import { harnessModelSchema } from "@flow-state-dev/core/harness";
import { z } from "zod";

/** How much a coding task takes: what an app's `simple` and `complex` models are chosen by. */
export const taskComplexitySchema = z.enum(["simple", "complex"]);
export type TaskComplexity = z.infer<typeof taskComplexitySchema>;

/** The models one harness's tasks run on when they name none. `simple` or `complex` left out runs `default`; that left out runs the harness's own. */
export const coderModelsSchema = z
  .object({ default: harnessModelSchema.optional(), simple: harnessModelSchema.optional(), complex: harnessModelSchema.optional() })
  .strict();
export type CoderModels = Readonly<z.infer<typeof coderModelsSchema>>;

/** {@link CoderModels} by harness id. */
export type ModelsByHarness = Readonly<Record<string, CoderModels | undefined>>;

/** @throws When `models` names a harness that isn't filled. */
export function requireFilled(models: ModelsByHarness = {}, ids: readonly string[]): void {
  const unknown = Object.keys(models).find((id) => !ids.includes(id));
  if (unknown !== undefined) throw new Error(`harnesses: \`models\` names ${JSON.stringify(unknown)}, which isn't one of this app's harnesses: ${ids.join(", ")}.`);
}

/** The model the app chose for a task of this complexity: its own, else the `default`. `undefined` when it chose neither. */
export function chosenModel(models: CoderModels | undefined, complexity: unknown): HarnessModel | undefined {
  const named = taskComplexitySchema.safeParse(complexity);
  return (named.success ? models?.[named.data] : undefined) ?? models?.default;
}
