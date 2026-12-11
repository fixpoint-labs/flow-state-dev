/**
 * The page's handle on the `teammates-admin` flow (`admin.ts`): its address and its settings view,
 * typed through a type import. A leaf with no block, beside the flow as `flows/lab-context-ref.mts`
 * is beside its own, so the page bundles it without the server's file code.
 */
import { viewRef } from "@flow-state-dev/client";
import type { AdminSettingsView } from "./admin.ts";

/** The flow the Settings screen reads and changes the app folder through. */
export const ADMIN_FLOW = "teammates-admin";

/** Where the Settings screen sets keys: a route of its own (`adminKeysAdapter`), so a key's value is never an action's recorded input. */
export const ADMIN_KEYS_PATH = "/api/flows/teammates-keys";

/** The app folder's settings, keys and whether a change waits for a restart. */
export const adminSettingsView = viewRef<AdminSettingsView>(ADMIN_FLOW, "settings");

/** The page meta tag that says the page sits behind `teammates serve`'s sign-in, where `POST /sign-out` signs out. */
export const SIGN_IN_META = "teammates-sign-in";
