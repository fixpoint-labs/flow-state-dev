/**
 * The page's handle on what each plugin adds to the rail (`plugin-adds.ts`'s flow, which
 * `server/app.ts` serves). A leaf with no block, so the page bundles it without the server's code.
 */
import { viewRef } from "@flow-state-dev/client";
import type { PluginAddsView, PluginIconsView } from "./plugin-adds.ts";

/** The flow whose `adds` view answers what each plugin adds to the rail, and `icons` view each one's icon. */
export const PLUGIN_ADDS_FLOW = "plugin-adds";

/** Each plugin's rail tabs and pages, by plugin name: `useView(pluginAddsView, {})`. */
export const pluginAddsView = viewRef<PluginAddsView>(PLUGIN_ADDS_FLOW, "adds");

/** Each plugin's icon, by plugin name, as a `data:` address: `useView(pluginIconsView, {})`. */
export const pluginIconsView = viewRef<PluginIconsView>(PLUGIN_ADDS_FLOW, "icons");
