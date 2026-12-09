/**
 * The page's handle on the `teammates-admin` flow (`admin.ts`): its address and its two views,
 * typed through a type import. A leaf with no block, beside the flow as `flows/lab-context-ref.mts`
 * is beside its own, so the page bundles it without the server's file code.
 */
import { viewRef } from "@flow-state-dev/client";
import type { AdminKitsView, AdminSettingsView } from "./admin.ts";

/** The flow the Settings and Kits screens read and change the app folder through. */
export const ADMIN_FLOW = "teammates-admin";

/** The app folder's settings, keys and whether a change waits for a restart. */
export const adminSettingsView = viewRef<AdminSettingsView>(ADMIN_FLOW, "settings");

/** Every kit the app folder holds, on or off. */
export const adminKitsView = viewRef<AdminKitsView>(ADMIN_FLOW, "kits");

/** The page meta tag that says the page sits behind `teammates serve`'s sign-in, where `POST /sign-out` signs out. */
export const SIGN_IN_META = "teammates-sign-in";
