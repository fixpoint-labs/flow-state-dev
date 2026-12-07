/**
 * `@flow-state-dev/core/hooks`: define a point, declare it in a block, fill
 * it from the block's config. See `docs/architecture/hooks.md`.
 */
export { defineHook, isHookDefinition } from "./define-hook";
export type {
  HookDefinition,
  HookDeclaration,
  HookDeclarationInput,
  HookDeclarationOptions,
  HookFillsConfig,
  HookInput,
  HookRescue
} from "./define-hook";
