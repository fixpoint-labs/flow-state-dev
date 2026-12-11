/**
 * `@flow-state-dev/core/hooks`: define a point, place it in a flow as a block
 * (`h.block`, `h.handler()`), fill it from the placing block's config. See
 * `docs/architecture/hooks.md`.
 */
export { defineHook } from "./define";
export { answerStarted, answerCompleted } from "./points";
export type { HookDefinition, HookFillsConfig, HookInput, HookPoint } from "./define-hook";
export type { HookAnswer, HookBlock, HookHandlerBuilder, HookHandlerConfig, HookPlacement } from "../blocks/hook-block";
