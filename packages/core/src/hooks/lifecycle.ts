/**
 * The framework's lifecycle points, as hooks. Each is a `defineHook` point the
 * framework declares and raises itself, with the failure rule it runs by:
 *
 * | Point | Filled through | A fill's failure |
 * |---|---|---|
 * | `requestStarted` | `request.hooks` | fails the request |
 * | `requestFinished` | `request.hooks` | rescued and reported |
 * | `actionErrored` | an entry's `hooks` | rescued and reported |
 * | `blockCompleted` | a block's `hooks` | fails the block |
 * | `blockErrored` | a block's `hooks` | rescued and reported; never for a suspension |
 *
 * Once the action's block has returned, no fill fails the request: only
 * `requestStarted`, which runs before anything else, can.
 *
 * @internal
 */
import { z } from "zod";
import { hookPointOf, lifecycleDeclaration, type HookDeclaration, type HookPoint } from "./define-hook";

/** A lifecycle point: the framework raises it itself, so no flow places it as a block. */
const definePoint = (config: Parameters<typeof hookPointOf>[0]): HookPoint => Object.freeze(hookPointOf(config));
import type { BlockDefinition } from "../types/block";

const requestValue = z.object({ requestId: z.string(), actionName: z.string() }).passthrough();

/** Raised before the action's block runs, with `{ requestId, actionName }`. */
const requestStartedHook = definePoint({ name: "requestStarted", inputSchema: requestValue });
/** Raised once a run ends, whatever the ending, with its `status` (and `output` or `error`). */
const requestFinishedHook = definePoint({ name: "requestFinished", inputSchema: requestValue });
/** Raised when the action's request fails, with `{ requestId, actionName, error }`. */
const actionErroredHook = definePoint({ name: "actionErrored", inputSchema: requestValue });
/** Raised after a block's output passes its schema, with that output. */
const blockCompletedHook = definePoint({ name: "blockCompleted", inputSchema: z.unknown() });
/** Raised when a block throws anything but a suspension, with the error. */
const blockErroredHook = definePoint({ name: "blockErrored", inputSchema: z.unknown() });

/** How each lifecycle point runs. The runtime raises each with its own declaration. */
export const REQUEST_STARTED: HookDeclaration = lifecycleDeclaration(requestStartedHook);
export const REQUEST_FINISHED: HookDeclaration = lifecycleDeclaration(requestFinishedHook, "report");
export const ACTION_ERRORED: HookDeclaration = lifecycleDeclaration(actionErroredHook, "report");
export const BLOCK_COMPLETED: HookDeclaration = lifecycleDeclaration(blockCompletedHook);
export const BLOCK_ERRORED: HookDeclaration = lifecycleDeclaration(blockErroredHook, "report");

/** The points every block declares without saying so. */
export const BLOCK_LIFECYCLE_DECLARATIONS: readonly HookDeclaration[] = [BLOCK_COMPLETED, BLOCK_ERRORED];

/** Every lifecycle hook, so a flow refuses a `defineHook` of its own under one of these names. */
export const LIFECYCLE_HOOKS: readonly HookPoint[] = [
  requestStartedHook,
  requestFinishedHook,
  actionErroredHook,
  blockCompletedHook,
  blockErroredHook
];

/** The points `request.hooks` fills. */
export const REQUEST_POINTS = ["requestStarted", "requestFinished"] as const;
/** The points an entry's `hooks` fills. */
export const ENTRY_POINTS = ["actionErrored"] as const;

/** `request.hooks`: the request's lifecycle points, each an ordered list of blocks. */
export type RequestHooksConfig = {
  readonly requestStarted?: readonly BlockDefinition<any, any>[];
  readonly requestFinished?: readonly BlockDefinition<any, any>[];
};

/** An entry's `hooks`: the action's lifecycle points, each an ordered list of blocks. */
export type EntryHooksConfig = {
  readonly actionErrored?: readonly BlockDefinition<any, any>[];
};

/**
 * Check a `hooks` map on a request or an entry: only its own points, each a
 * list. Refuses an unknown point by name, listing the ones it takes.
 */
export function assertLifecycleHooks(
  where: string,
  noun: string,
  hooks: unknown,
  points: readonly string[]
): void {
  if (hooks === undefined) return;
  if (typeof hooks !== "object" || hooks === null || Array.isArray(hooks)) {
    throw new Error(`${where}.hooks must be an object of point name to a list of blocks (${points.join(", ")}).`);
  }
  for (const [name, list] of Object.entries(hooks)) {
    if (!points.includes(name)) {
      throw new Error(
        `${where}.hooks.${name} is not a point ${noun} raises. ` +
          `It takes ${points.map((p) => `"${p}"`).join(", ")}.`
      );
    }
    if (!Array.isArray(list)) {
      throw new Error(`${where}.hooks.${name} must be a list of blocks.`);
    }
  }
}

/** Old lifecycle fields, refused by name with what replaces each. */
const RETIRED_REQUEST_FIELDS: Readonly<Record<string, string>> = {
  onStarted: "request.hooks.requestStarted",
  onFinished: "request.hooks.requestFinished",
  onCompleted: "request.hooks.requestFinished (it runs with status \"completed\")",
  onErrored: "request.hooks.requestFinished (it runs with status \"failed\" and the error), or an entry's hooks.actionErrored"
};
const RETIRED_ENTRY_FIELDS: Readonly<Record<string, string>> = {
  onCompleted: "request.hooks.requestFinished (it runs with status \"completed\")",
  onErrored: "the entry's hooks.actionErrored"
};
const RETIRED_BLOCK_FIELDS: Readonly<Record<string, string>> = {
  onCompleted: "hooks: { blockCompleted: [block] }",
  onErrored: "hooks: { blockErrored: [block] }"
};

function refuseRetired(
  value: unknown,
  fields: Readonly<Record<string, string>>,
  name: (field: string) => string
): void {
  if (typeof value !== "object" || value === null) return;
  for (const [field, replacement] of Object.entries(fields)) {
    if ((value as Record<string, unknown>)[field] !== undefined) {
      throw new Error(`${name(field)} was removed. Use ${replacement}: a list of blocks.`);
    }
  }
}

/** Refuse the four old request lifecycle fields, naming the replacement. */
export function refuseRetiredRequestFields(where: string, request: unknown): void {
  refuseRetired(request, RETIRED_REQUEST_FIELDS, (field) => `${where}.${field}`);
}

/** Refuse an entry's `onCompleted` / `onErrored`, naming the replacement. */
export function refuseRetiredEntryFields(where: string, entry: unknown): void {
  refuseRetired(entry, RETIRED_ENTRY_FIELDS, (field) => `${where}.${field}`);
}

/** Refuse a block config's `onCompleted` / `onErrored`, naming the replacement. */
export function refuseRetiredBlockFields(blockName: string, config: unknown): void {
  refuseRetired(config, RETIRED_BLOCK_FIELDS, (field) => `Block "${blockName}": ${field}`);
}

/**
 * A flow's resolved request and action lifecycle fills, which the runtime
 * reads and nothing else: `defineFlow` builds it from `request.hooks` and every
 * entry's `hooks` as the flow is built, so every source of fills (a kit's fills
 * among them) arrives through one place.
 */
export type LifecycleFills = {
  readonly requestStarted: readonly BlockDefinition<any, any>[];
  readonly requestFinished: readonly BlockDefinition<any, any>[];
  /**
   * An entry's `actionErrored` fills, keyed by the entry's `hooks` object. A
   * copy of an entry (a task entry behind its claim gate, a flow's `tools`
   * applied) spreads the entry, so it carries the same object.
   */
  readonly actionErrored: WeakMap<object, readonly BlockDefinition<any, any>[]>;
};

/**
 * Resolve a flow's request and action lifecycle fills, as the flow is built:
 * the flow's own `request.hooks` first, then a kit's request-point fills in
 * the order its slot merged them (ER-2).
 *
 * @param kitFills A kit's fills of the request points, as the session config carries them.
 */
export function resolveLifecycleFills(
  request: { hooks?: RequestHooksConfig } | undefined,
  cores: Iterable<readonly [string, { hooks?: EntryHooksConfig }]>,
  kitFills: readonly { readonly hook: HookPoint; readonly block: BlockDefinition<any, any> }[] = []
): LifecycleFills {
  const actionErrored = new WeakMap<object, readonly BlockDefinition<any, any>[]>();
  for (const [, core] of cores) {
    if (core.hooks !== undefined) actionErrored.set(core.hooks, [...(core.hooks.actionErrored ?? [])]);
  }
  const fromKits = (hook: HookPoint) => kitFills.filter((fill) => fill.hook === hook).map((fill) => fill.block);
  return {
    requestStarted: [...(request?.hooks?.requestStarted ?? []), ...fromKits(requestStartedHook)],
    requestFinished: [...(request?.hooks?.requestFinished ?? []), ...fromKits(requestFinishedHook)],
    actionErrored
  };
}
