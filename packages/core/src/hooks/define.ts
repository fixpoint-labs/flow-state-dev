/**
 * `defineHook`: make a hook a flow can place as a block.
 *
 * Its own module, apart from `./define-hook`: the hook block builders import
 * the block builders, which import the lifecycle points (`./lifecycle`), which
 * are made from `./define-hook`. Kept here, defining a hook never waits on that
 * chain, so no module in it is read before it has loaded.
 */
import type { ZodTypeAny } from "zod";
import { hookBlockOf, hookHandlerOf } from "../blocks/hook-block";
import { hookPointOf, type HookDefinition } from "./define-hook";

/**
 * Make a hook: a named point, the schema of the value it is raised with, and
 * optionally the schema of what its fills return.
 *
 * ```ts
 * export const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });
 * sequencer({ name: "review", hooks: { reviewed: [notify] } }).step(judge).tap(reviewed.block);
 * ```
 */
export function defineHook<TSchema extends ZodTypeAny, TOutputSchema extends ZodTypeAny | undefined = undefined>(config: {
  name: string;
  inputSchema: TSchema;
  outputSchema?: TOutputSchema;
}): HookDefinition<TSchema, TOutputSchema> {
  const hook = hookPointOf(config) as HookDefinition<TSchema, TOutputSchema>;
  // Each read makes a new block: one placement each.
  Object.defineProperty(hook, "block", { enumerable: false, get: () => hookBlockOf(hook) });
  Object.defineProperty(hook, "handler", { enumerable: false, value: (handlerConfig: never) => hookHandlerOf(hook, handlerConfig) });
  return Object.freeze(hook);
}
