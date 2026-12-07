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
import { defineHook, toHookDeclaration, type HookDeclaration, type HookDefinition } from "./define-hook";

const requestValue = z.object({ requestId: z.string(), actionName: z.string() }).passthrough();

/** Raised before the action's block runs, with `{ requestId, actionName }`. */
export const requestStartedHook = defineHook({ name: "requestStarted", inputSchema: requestValue });
/** Raised once a run ends, whatever the ending, with its `status` (and `output` or `error`). */
export const requestFinishedHook = defineHook({ name: "requestFinished", inputSchema: requestValue });
/** Raised when the action's request fails, with `{ requestId, actionName, error }`. */
export const actionErroredHook = defineHook({ name: "actionErrored", inputSchema: requestValue });
/** Raised after a block's output passes its schema, with that output. */
export const blockCompletedHook = defineHook({ name: "blockCompleted", inputSchema: z.unknown() });
/** Raised when a block throws anything but a suspension, with the error. */
export const blockErroredHook = defineHook({ name: "blockErrored", inputSchema: z.unknown() });

/** How each lifecycle point runs. The runtime raises each with its own declaration. */
export const REQUEST_STARTED: HookDeclaration = toHookDeclaration("request", requestStartedHook);
export const REQUEST_FINISHED: HookDeclaration = toHookDeclaration("request", requestFinishedHook, { rescue: "report" });
export const ACTION_ERRORED: HookDeclaration = toHookDeclaration("action", actionErroredHook, { rescue: "report" });
export const BLOCK_COMPLETED: HookDeclaration = toHookDeclaration("block", blockCompletedHook);
export const BLOCK_ERRORED: HookDeclaration = toHookDeclaration("block", blockErroredHook, { rescue: "report" });

/** The points every block declares without saying so. */
export const BLOCK_LIFECYCLE_DECLARATIONS: readonly HookDeclaration[] = [BLOCK_COMPLETED, BLOCK_ERRORED];

/** Every lifecycle hook, so a flow refuses a `defineHook` of its own under one of these names. */
export const LIFECYCLE_HOOKS: readonly HookDefinition[] = [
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
  readonly requestStarted?: readonly import("../types/block").BlockDefinition<any, any>[];
  readonly requestFinished?: readonly import("../types/block").BlockDefinition<any, any>[];
};

/** An entry's `hooks`: the action's lifecycle points, each an ordered list of blocks. */
export type EntryHooksConfig = {
  readonly actionErrored?: readonly import("../types/block").BlockDefinition<any, any>[];
};

/**
 * Check a `hooks` map on a request or an entry: only its own points, each a
 * list. Refuses an unknown point by name, listing the ones it takes.
 */
export function assertLifecycleHooks(
  where: string,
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
        `${where}.hooks.${name} is not a point ${where.slice(where.lastIndexOf(": ") + 1).trim()} raises. ` +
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
  refuseMiddleware(`Block "${blockName}"`, config);
}

/**
 * Refuse a `middleware` key by name. There is no middleware: work attaches at
 * a point as a hook fill. A flow, a flow copy, a block or an app that set the
 * key would otherwise run with it silently ignored.
 */
export function refuseMiddleware(where: string, value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  if (!Object.hasOwn(value, "middleware")) return;
  throw new Error(
    `${where} sets "middleware", which is not an option and is never read. ` +
      "Attach work at a point with a hook instead: request.hooks, an entry's hooks, or a block's hooks " +
      "(blockCompleted, blockErrored, or a point the block declares)."
  );
}
