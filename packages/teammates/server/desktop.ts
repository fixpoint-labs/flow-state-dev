/**
 * What a desktop app around Teammates (the Mac app) takes from it, as
 * `@flow-state-dev/teammates/desktop`: the app-folder functions its first run writes with, so the
 * folder is the one `init` and the Settings screen make; doctor's check; and the start messages
 * `teammates start` sends a parent over IPC. A checkout export, not published: the Mac app bundles
 * it from this source. The page's side of the app is `@flow-state-dev/teammates/desktop-bridge`.
 */
export { KEYS, saveSettings, setKeys } from "./admin-ops.ts";
export type { Check } from "./doctor.ts";
export { initAppFolder, MODEL_FOR_KEY, modelForKeys } from "./init.ts";
export { HARNESSES, readSettings, SETTINGS_FILE } from "./settings.ts";
export type { StartMessage } from "./supervise.ts";
export { harnessName } from "../src/lib/harness-name.ts";
