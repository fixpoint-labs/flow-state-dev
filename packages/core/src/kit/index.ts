/**
 * Kits: the installable unit above a flow, and the slots kits fill in each
 * other. See `define-kit.ts`; the engine installs them (`createFlowState({ kits })`).
 */
export {
  defineKit,
  slot,
  type AnyKitFactory,
  type HooksSlot,
  type HookFileFill,
  type HookSlotFill,
  type HookSlotKeys,
  type AuthoredEntry,
  type AuthoredListSlot,
  type KeyedSlot,
  type KitDefinition,
  type KitFactory,
  type KitInstallation,
  type KitInstallInput,
  type KitInstance,
  type KitStartedHost,
  type KitUserCell,
  type KitWithheld,
  type ListSlot,
  type SlotDeclaration,
  type SlotFile,
  type SlotFiles,
  type SlotKey,
  type SlotOptions,
  type SlotValue,
} from "./define-kit";
