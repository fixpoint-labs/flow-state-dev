// FIX-3520.
/**
 * The model an app runs each harness's tasks on when a task names none
 * (`harnesses({ models })`): a default, and one each for the tasks filed as
 * `simple` and as `complex`.
 *
 * - **The default stands in for the harness's own** ({@link withDefaultModels}):
 *   a task that names no model runs it, and so does one whose own model is refused.
 * - **`simple` and `complex` are a task's model that its filer didn't name**
 *   ({@link modelForComplexity}): checked at the first claim as a named one is.
 */
import type { Harness, HarnessModel } from "@flow-state-dev/core/harness";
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

/**
 * `harnesses`, each with the app's default model in place of its own.
 *
 * @throws When `models` names a harness that isn't filled.
 */
export function withDefaultModels(harnesses: Readonly<Record<string, Harness>>, models: ModelsByHarness = {}): Readonly<Record<string, Harness>> {
  const unknown = Object.keys(models).find((id) => !Object.hasOwn(harnesses, id));
  if (unknown !== undefined) throw new Error(`harnesses: \`models\` names ${JSON.stringify(unknown)}, which isn't one of this app's harnesses: ${Object.keys(harnesses).join(", ")}.`);
  return Object.fromEntries(
    Object.entries(harnesses).map(([id, harness]) => {
      const defaultModel = models[id]?.default;
      return [id, defaultModel === undefined ? harness : { ...harness, defaultModel }];
    }),
  );
}

/** The model the app chose for a task of this complexity, or `undefined` when it chose none or the task doesn't say. */
export function modelForComplexity(models: CoderModels | undefined, complexity: unknown): HarnessModel | undefined {
  const named = taskComplexitySchema.safeParse(complexity);
  return named.success ? models?.[named.data] : undefined;
}
