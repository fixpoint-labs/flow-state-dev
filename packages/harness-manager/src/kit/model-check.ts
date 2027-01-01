/**
 * The two checks a coding task's model gets.
 *
 * At filing ({@link unlistedModel}): a model its coder's harness lists without
 * refuses the filing, naming what it does list. A list that can't be read
 * refuses nothing.
 *
 * At its first claim, once ({@link checkTaskModel}): the model the task
 * carries must be one its harness lists, the whole selection (a variant's
 * params included). Anything else (a model it doesn't list, a list that
 * failed, a harness that lists none) runs the app's default when the list has
 * it, else the harness's `defaultModel`, and the refusal, naming the model and why, is frozen beside it, so
 * the run record and the coding board can say it. A run never starts on a
 * model its harness can't run, and never falls to the default untold.
 *
 * A model equal to the harness's own `defaultModel` is not checked: refusing
 * it would land on the same model. A harness that names no `defaultModel`
 * freezes the default its list marks at the claim, so a later move of the
 * vendor's default never reaches the task.
 */
import { deepEqual, withTimeout, errorText } from "@flow-state-dev/core/helpers";
import { harnessModelLabel, type Harness, type HarnessModel, type HarnessModelInfo, type HarnessModelList } from "@flow-state-dev/core/harness";
import { NETWORK_CALL_TIMEOUT_MS } from "../timeouts";

/** A selection's params, as one record: an absent set is an empty one. */
const paramsOf = (model: HarnessModel): Readonly<Record<string, unknown>> => (typeof model === "string" ? {} : (model.params ?? {}));

/**
 * The params a listed variant names, as one record. A list reports them as
 * `{ id, value }` pairs (Cursor's), or as a record; anything else names none
 * this can match.
 */
export function variantParams(params: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(params)) {
    const pairs = params.filter((pair): pair is { id: string; value: unknown } => typeof pair?.id === "string");
    return pairs.length === params.length ? Object.fromEntries(pairs.map((pair) => [pair.id, pair.value])) : undefined;
  }
  return typeof params === "object" && params !== null ? (params as Record<string, unknown>) : undefined;
}

/** Whether `listed` holds `model`: its id, and, for a selection with params, a variant with exactly those. */
function listsModel(listed: readonly HarnessModelInfo[], model: HarnessModel): boolean {
  const id = typeof model === "string" ? model : model.id;
  const entry = listed.find((info) => info.id === id);
  if (entry === undefined) return false;
  const params = paramsOf(model);
  if (Object.keys(params).length === 0) return true;
  const variants = (entry as { variants?: unknown }).variants;
  return Array.isArray(variants) && variants.some((variant) => deepEqual(variantParams((variant as { params?: unknown })?.params), params));
}

/** `harness`'s model list, waited for a bounded time and never thrown: a list that fails says why. */
export function readModels(harness: Harness, signal?: AbortSignal): Promise<HarnessModelList> {
  if (harness.models === undefined) return Promise.resolve({ status: "failed", reason: `harness ${harness.id} lists no models` });
  return untilStopped(withTimeout(harness.models(signal === undefined ? undefined : { signal }), NETWORK_CALL_TIMEOUT_MS, `${harness.id}'s model list`), signal).catch(
    (error: unknown) => {
      // A caller stopped while it waited: the stop, not the list, ended it.
      signal?.throwIfAborted();
      return { status: "failed" as const, reason: errorText(error) };
    },
  );
}

/**
 * The models `harness` lists when `model` isn't one of them, for a filing's
 * refusal; `undefined` when it lists it, when it is the harness's own
 * `defaultModel`, or when the list can't be read (the claim checks again).
 */
export async function unlistedModel(harness: Harness, model: HarnessModel): Promise<readonly HarnessModelInfo[] | undefined> {
  if (deepEqual(model, harness.defaultModel)) return undefined;
  const list = await readModels(harness);
  return list.status !== "models" || listsModel(list.models, model) ? undefined : list.models;
}

/** What the check decided: the model the run freezes, and why the task's was refused, or `null`. */
export interface CheckedModel {
  readonly model: HarnessModel | null;
  readonly refused: string | null;
}

/** Wait for `work`, or reject with the stop's reason the moment `signal` stops: a list that ignores it never holds a claim. */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const stopped = () => reject(signal.reason);
    signal.addEventListener("abort", stopped, { once: true });
    work.then(
      (value) => (signal.removeEventListener("abort", stopped), resolve(value)),
      (error: unknown) => (signal.removeEventListener("abort", stopped), reject(error)),
    );
  });
}

/**
 * Check the model a task carries against what its harness lists, and resolve
 * the model the run freezes: the task's, else the harness's `defaultModel`,
 * else the default its list marks now. A harness that names no default and
 * can't report one freezes `null`, and the run takes the harness's own options.
 *
 * @param harness The harness the task runs on.
 * @param model The task's model; `null` for none, which runs the default unchecked.
 * @param signal Stops the list being waited for: the check rejects at once, freezing nothing.
 * @param appDefault The model the app chose in place of the harness's default: what a refused model falls to, when the list has it.
 * @returns The model to freeze, and the refusal to freeze beside it.
 */
export async function checkTaskModel(harness: Harness, model: HarnessModel | null, signal?: AbortSignal, appDefault?: HarnessModel): Promise<CheckedModel> {
  const declared = harness.defaultModel ?? null;
  if (declared !== null && (model === null || deepEqual(model, declared))) return { model: declared, refused: null };
  let asked: Promise<HarnessModelList> | undefined;
  const listed = (): Promise<HarnessModelList> => (asked ??= readModels(harness, signal));
  /** The app's default if listed, else the one the harness names, else the one its list marks. */
  const fallback = async (): Promise<HarnessModel | null> => {
    if (declared !== null && appDefault === undefined) return declared;
    const list = await listed();
    if (appDefault !== undefined && list.status === "models" && listsModel(list.models, appDefault)) return appDefault;
    if (declared !== null) return declared;
    return list.status === "models" ? (list.models.find((info) => info.isDefault)?.id ?? null) : null;
  };
  if (model === null) return { model: await fallback(), refused: null };
  const list = await listed();
  const why =
    harness.models === undefined
      ? `harness ${harness.id} lists no models`
      : list.status !== "models"
        ? `harness ${harness.id} couldn't list its models (${list.reason})`
        : listsModel(list.models, model)
          ? undefined
          : `harness ${harness.id} doesn't list it`;
  if (why === undefined) return { model, refused: null };
  const instead = await fallback();
  return {
    model: instead,
    refused: `model ${harnessModelLabel(model)} was refused: ${why}, so the run uses ${instead === null ? "its own default" : `its default, ${harnessModelLabel(instead)}`}.`,
  };
}
