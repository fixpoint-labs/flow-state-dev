/**
 * The host legs w, seam and j5 write at: the probe flow, and the flow that
 * declares the pins its `pinsSeen` view reads, over one SQLite file the goal
 * reads back. Every request is answered as its one user, as Workstation answers its own.
 */
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import flows, { PROBE_ORG, PROBE_USER } from "./probe-flow.mts";

const file = process.env.CLOSURE_PROBE_STORE;
if (file === undefined) throw new Error("setup: CLOSURE_PROBE_STORE names the probe host's SQLite file");

export default createFlowState({
  flows: flows as never,
  stores: { default: { primary: sqliteStores({ filename: file }) } },
  resolvePrincipal: () => ({ userId: PROBE_USER, orgId: PROBE_ORG }),
});
