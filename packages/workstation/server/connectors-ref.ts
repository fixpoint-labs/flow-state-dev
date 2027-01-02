/** The page's handle on the connectors kit's flow. A leaf with no block, so the page bundles it without the server's code. */
import { viewRef } from "@flow-state-dev/client";
import type { CONNECTORS_FLOW as Flow, ConnectorView } from "@flow-state-dev/tools/connectors";

/** The flow the kit serves: its `setPermission`, `connect`, `startSignIn`, `finishSignIn` and `signOut` actions. */
export const CONNECTORS_FLOW: typeof Flow = "connectors";

/** One connector's connection and tools: `useView(connectorView, { connector })`. */
export const connectorView = viewRef<ConnectorView>(CONNECTORS_FLOW, "show");
