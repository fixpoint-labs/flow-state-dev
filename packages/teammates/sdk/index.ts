/**
 * `@flow-state-dev/teammates`: what a kit's code imports. A kit's `kit.ts` default-exports a plain
 * FSD kit, made with {@link defineKit}, that requires {@link workforce} and fills its slots; its
 * blocks are made with the builders re-exported here, the flows its `install` serves (which its
 * screens call) with `defineFlow` and `defineView`, and its schemas with `z`. When Teammates loads
 * a kit, this package and `zod` resolve to the running copy of Teammates, so a kit folder needs no
 * `node_modules` of its own.
 */
export { defineCapability, defineFlow, defineKit, defineView, evaluator, generator, handler, router, sequencer } from "@flow-state-dev/core";
export type { BlockDefinition, CapabilityRef, FlowInstance } from "@flow-state-dev/core";
export { workforce } from "@flow-state-dev/workforce/kit";
export { z } from "zod";
