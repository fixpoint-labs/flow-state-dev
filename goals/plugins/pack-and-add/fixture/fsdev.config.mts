/**
 * App B: a host on `@flow-state-dev/app/host`'s readers, as an app's `start`
 * hook would wire them. Its working root is `PLUGINS_APP_ROOT`; `HOME` is the
 * goal's, so the trust record is the goal's own.
 *
 * The walk gets the real scopes, the trust record, the enables `add` wrote and
 * the plugin check; the kits are app B's own `notes`, then the bundled kit of
 * each plugin the same gate passes.
 */
import { dirname } from "node:path";
import { checkPlugin, pluginKits, readEnables, resolveScopes, resolveTrust } from "@flow-state-dev/app/host";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { notes } from "./kits.mts";

const folders = {
  scopes: resolveScopes({ workingRoot: process.env.PLUGINS_APP_ROOT! }),
  trusted: async (scopePath: string) => (await resolveTrust(dirname(scopePath), [])).trusted,
  enables: readEnables,
  plugin: checkPlugin,
};

export default createFlowState({
  kits: [notes(), ...(await pluginKits(folders)).map(({ kit }) => kit() as never)],
  folders,
  stores: { default: { primary: inMemoryStores() } },
});
