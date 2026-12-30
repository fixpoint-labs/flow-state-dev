/**
 * Decision Log plugin kit (`kit/index.ts`).
 *
 * Contributes:
 * - `workforce.uses`: the `decisionLog` mixin (`recordDecision`,
 *   `updateDecision`, `listDecisions` tools + `brief` context preset)
 * - `workstation.panelTabs`: a `Decisions` tab on every teammate's right panel,
 *   listing every decision by status, each opening its own sheet
 * - `workstation.sheets`: `Decision`, one decision opened from the tab, and
 *   `Decision Log`, the whole ledger, both backed by the `decision-log` flow
 *
 * Kit refs are declared inline (`AnyKitFactory` shape) so the packed bundle
 * imports only `@flow-state-dev/core` and `zod`, which every Workstation host
 * resolves through its built-in host-library hooks without extra dependencies.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createDecisionLogMixin } from "./mixin";
import { createDecisionLogFlow } from "./flow";
import { decisionLogConfigSchema } from "./schema";

const WORKSTATION_KIT = {
  kitName: "workstation",
  slots: {
    panelTabs: "workstation.panelTabs",
    sheets: "workstation.sheets",
  },
} as const;

const WORKFORCE_KIT = {
  kitName: "workforce",
  slots: {
    uses: "workforce.uses",
  },
} as const;

/** Absolute path to a UI fill inside this installed plugin's `ui/` folder. */
function uiEntry(file: string): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
}

export default defineKit({
  name: "decision-log",
  config: decisionLogConfigSchema,
  requires: [WORKSTATION_KIT, WORKFORCE_KIT],
  contributes: ({ config }) => ({
    [WORKFORCE_KIT.slots.uses]: [createDecisionLogMixin(config)],
    [WORKSTATION_KIT.slots.panelTabs]: {
      decisions: {
        title: "Decisions",
        icon: "scale",
        entry: uiEntry("decisions-tab.tsx"),
      },
    },
    [WORKSTATION_KIT.slots.sheets]: {
      "decision-log/ledger": {
        title: "Decision Log",
        entry: uiEntry("ledger-sheet.tsx"),
      },
      "decision-log/decision": {
        title: "Decision",
        entry: uiEntry("decision-sheet.tsx"),
      },
    },
  }),
  install: ({ config }) => ({
    flows: [createDecisionLogFlow(config)],
  }),
});
