/**
 * The page's handles on the app kit's admin flow (`@flow-state-dev/app/host`'s `appAdmin`, which
 * `server/app.ts` serves): its settings and keys views. A leaf with no block, beside the flow as
 * `flows/lab-context-ref.mts` is beside its own, so the page bundles it without the server's code.
 * Also the meta tag `teammates serve`'s gateway writes into each page it passes on.
 */
import { viewRef } from "@flow-state-dev/client";
import { APP_ADMIN_FLOW, APP_ADMIN_KEYS_VIEW, APP_ADMIN_SETTINGS_VIEW } from "@flow-state-dev/app/react";

/** The folder's settings by scope, whether a change waits for a restart, and the last failed start. */
export const adminSettingsView = viewRef(APP_ADMIN_FLOW, APP_ADMIN_SETTINGS_VIEW);

/** Each key the app takes: set or not, and where from. Never its value. */
export const adminKeysView = viewRef(APP_ADMIN_FLOW, APP_ADMIN_KEYS_VIEW);

/** The page meta tag that says the page sits behind `teammates serve`'s sign-in, where `POST /sign-out` signs out. */
export const SIGN_IN_META = "teammates-sign-in";
