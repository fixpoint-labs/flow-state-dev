// FIX-2878; epic FIX-2876 ER-12.
/**
 * The model check a coding task's first claim runs, once: the model the task
 * carries must be one its harness lists, the whole selection (a variant's
 * params included). Anything else (a model it doesn't list, a list that
 * failed, a harness that lists none) runs the harness's `defaultModel`
 * instead, and the refusal, naming the model and why, is frozen beside it, so
 * the run record and the coding board can say it. A run never starts on a
 * model its harness can't run, and never falls to the default untold.
 *
 * A model equal to the harness's own `defaultModel` is not checked: refusing
 * it would land on the same model.
 */
import { deepEqual, withTimeout } from "@flow-state-dev/core/helpers";
import type { Harness, HarnessModel, HarnessModelInfo } from "@flow-state-dev/core/harness";
import { NETWORK_CALL_TIMEOUT_MS } from "../timeouts";

/** A model as a user reads it: its id, then its params. */
export function modelName(model: HarnessModel): string {
  if (typeof model === "string") return model;
  const params = Object.entries(model.params ?? {});
  return params.length === 0 ? model.id : `${model.id} (${params.map(([name, value]) => `${name} ${String(value)}`).join(", ")})`;
}

/** A selection's params, as one record: an absent set is an empty one. */
const paramsOf = (model: HarnessModel): Readonly<Record<string, unknown>> => (typeof model === "string" ? {} : (model.params ?? {}));

/**
 * The params a listed variant names, as one record. A list reports them as
 * `{ id, value }` pairs (Cursor's), or as a record; anything else names none
 * this can match.
 */
function variantParams(params: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(params)) {
    const pairs = params.filter((pair): pair is { id: string; value: unknown } => typeof pair?.id === "string");
    return pairs.length === params.length ? Object.fromEntries(pairs.map((pair) => [pair.id, pair.value])) : undefined;
  }
  return typeof params === "object" && params !== null ? (params as Record<string, unknown>) : undefined;
}

/** Whether `listed` holds `model`: its id, and, for a selection with params, a variant with exactly those. */
function lists(listed: readonly HarnessModelInfo[], model: HarnessModel): boolean {
  const id = typeof model === "string" ? model : model.id;
  const entry = listed.find((info) => info.id === id);
  if (entry === undefined) return false;
  const params = paramsOf(model);
  if (Object.keys(params).length === 0) return true;
  const variants = (entry as { variants?: unknown }).variants;
  return Array.isArray(variants) && variants.some((variant) => deepEqual(variantParams((variant as { params?: unknown })?.params), params));
}

/** What the check decided: the model the run freezes, and why the task's was refused, or `null`. */
export interface CheckedModel {
  readonly model: HarnessModel | null;
  readonly refused: string | null;
}

/**
 * Check the model a task carries against what its harness lists.
 *
 * @param harness The harness the task runs on.
 * @param model The task's model; `null` for none, which runs the default unchecked.
 * @param signal Stops the list being waited for.
 * @returns The model to freeze, and the refusal to freeze beside it.
 */
export async function checkTaskModel(harness: Harness, model: HarnessModel | null, signal?: AbortSignal): Promise<CheckedModel> {
  const fallback = harness.defaultModel ?? null;
  if (model === null || (fallback !== null && deepEqual(model, fallback))) return { model: model ?? fallback, refused: null };
  const instead = fallback === null ? "its own default" : `its default, ${modelName(fallback)}`;
  const refuse = (why: string): CheckedModel => ({ model: fallback, refused: `model ${modelName(model)} was refused: ${why}, so the run uses ${instead}.` });
  if (harness.models === undefined) return refuse(`harness ${harness.id} lists no models`);
  const list = await withTimeout(harness.models(signal === undefined ? undefined : { signal }), NETWORK_CALL_TIMEOUT_MS, `${harness.id}'s model list`).catch(
    (error: unknown) => ({ status: "failed" as const, reason: error instanceof Error ? error.message : String(error) }),
  );
  // A claim stopped while it waited freezes nothing: the stop, not the list, ended it.
  signal?.throwIfAborted();
  if (list.status !== "models") return refuse(`harness ${harness.id} couldn't list its models (${list.reason})`);
  return lists(list.models, model) ? { model, refused: null } : refuse(`harness ${harness.id} doesn't list it`);
}
