/**
 * `@flow-state-dev/core/hooks`: define a point, declare it in a block, fill
 * it from the block's config. See `docs/architecture/hooks.md`.
 */
export { defineHook } from "./define-hook";
export { answerStarted, answerCompleted } from "./points";
export type {
  HookDefinition,
  HookDeclaration,
  HookDeclarationInput,
  HookDeclarationOptions,
  HookFillsConfig,
  HookInput,
  HookRescue
} from "./define-hook";
