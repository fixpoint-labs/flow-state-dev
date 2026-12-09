/**
 * The page's handle on the `teammates-admin` flow (`server/admin.ts`): its address and its two
 * views, typed through a type import. A leaf with no block, so the page bundles it without the
 * server's file code.
 */
import { viewRef } from "@flow-state-dev/client";
import type { AdminKitsView, AdminSettingsView } from "../../server/admin.ts";

/** The flow the Settings and Kits screens read and change the app folder through. */
export const ADMIN_FLOW = "teammates-admin";

/** The app folder's settings, keys and whether a change waits for a restart. */
export const adminSettingsView = viewRef<AdminSettingsView>(ADMIN_FLOW, "settings");

/** Every kit the app folder holds, on or off. */
export const adminKitsView = viewRef<AdminKitsView>(ADMIN_FLOW, "kits");
