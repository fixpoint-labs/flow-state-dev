/**
 * `@flow-state-dev/teammates`: what a kit's code imports. A kit's `kit.ts` default-exports
 * {@link defineTeammatesKit}; its blocks are made with the builders re-exported here, its flows
 * (which its screens call) with `defineFlow`, and its schemas with `z`. When Teammates loads a kit, this package and `zod` resolve to the running
 * copy of Teammates, so a kit folder needs no `node_modules` of its own.
 */
import type { BlockDefinition, CapabilityRef, FlowInstance } from "@flow-state-dev/core";

export { defineCapability, defineFlow, defineView, evaluator, generator, handler, router, sequencer } from "@flow-state-dev/core";
export type { BlockDefinition, CapabilityRef, FlowInstance } from "@flow-state-dev/core";
export { z } from "zod";

/** The points a kit's hooks fill, on every teammate's conversation. */
export interface TeammatesKitHooks {
  /** A request to a teammate starts: its input is the request's. */
  readonly requestStarted?: readonly BlockDefinition<any, any>[];
  /** A request to a teammate has finished. */
  readonly requestFinished?: readonly BlockDefinition<any, any>[];
  /** A task a teammate filed has ended, and the teammate is hearing it: `{ notice, task, board }`. */
  readonly taskSettled?: readonly BlockDefinition<any, any>[];
}

/** What a kit adds beyond its `workforce/` folder. Every field is optional. */
export interface TeammatesKitDefinition {
  /** Blocks on the points of every teammate's conversation. */
  readonly hooks?: TeammatesKitHooks;
  /** Capabilities every teammate uses: their context, tools and resources. */
  readonly uses?: readonly CapabilityRef[];
  /** Flows the kit serves beside Teammates' own, which its screens can call. */
  readonly flows?: readonly FlowInstance<any, any>[];
}

/** A kit's `kit.ts` default export, as {@link defineTeammatesKit} returns it. */
export interface TeammatesKit extends TeammatesKitDefinition {
  readonly kind: "teammates-kit";
}

const HOOK_POINTS = ["requestStarted", "requestFinished", "taskSettled"] as const;

/**
 * Define what a kit adds in code: `export default defineTeammatesKit({ hooks, uses, flows })`.
 * @throws On a key it doesn't take, or a hook point that isn't one, naming it.
 */
export function defineTeammatesKit(definition: TeammatesKitDefinition): TeammatesKit {
  for (const key of Object.keys(definition)) {
    if (key !== "hooks" && key !== "uses" && key !== "flows") throw new Error(`defineTeammatesKit: "${key}" is not something a kit defines. It takes hooks, uses and flows.`);
  }
  for (const point of Object.keys(definition.hooks ?? {})) {
    if (!(HOOK_POINTS as readonly string[]).includes(point)) throw new Error(`defineTeammatesKit: "${point}" is not a hook point. The points are ${HOOK_POINTS.join(", ")}.`);
  }
  return { ...definition, kind: "teammates-kit" };
}
