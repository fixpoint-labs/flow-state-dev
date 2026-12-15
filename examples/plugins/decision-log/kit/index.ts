/**
 * Decision Log plugin kit (`kit/index.ts`).
 *
 * Contributes:
 * - `workforce.uses`: the `decisionLog` capability (`recordDecision`,
 *   `updateDecision`, `listDecisions` tools + `brief` context preset)
 * - `teammates.tabs`: a collapsible `Decisions` sidebar section (`order: 15`)
 * - `teammates.tabItems`: two items inside `Decisions` opening the ledger and
 *   proposed-triage sheets
 * - `teammates.sheets`: two interactive sheets (`Decision Log` and
 *   `Proposed Decisions`) backed by the `decision-log` flow
 *
 * Kit refs are declared inline (`AnyKitFactory` shape) so the packed bundle
 * imports only `@flow-state-dev/core` and `zod`, which every Teammates host
 * resolves through its built-in host-library hooks without extra dependencies.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createDecisionLogCapability } from "./capability";
import { createDecisionLogFlow } from "./flow";
import { decisionLogConfigSchema } from "./schema";

const TEAMMATES_KIT = {
  kitName: "teammates",
  slots: {
    tabs: "teammates.tabs",
    tabItems: "teammates.tabItems",
    sheets: "teammates.sheets",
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
  requires: [TEAMMATES_KIT, WORKFORCE_KIT],
  contributes: ({ config }) => ({
    [WORKFORCE_KIT.slots.uses]: [createDecisionLogCapability(config)],
    [TEAMMATES_KIT.slots.tabs]: {
      decisions: {
        title: "Decisions",
        order: 15,
        entry: uiEntry("decisions-tab.tsx"),
      },
    },
    [TEAMMATES_KIT.slots.tabItems]: {
      "decisions/ledger": {
        opens: "decision-log/ledger",
        entry: uiEntry("ledger-item.tsx"),
      },
      "decisions/proposed": {
        opens: "decision-log/proposed",
        entry: uiEntry("proposed-item.tsx"),
      },
    },
    [TEAMMATES_KIT.slots.sheets]: {
      "decision-log/ledger": {
        title: "Decision Log",
        entry: uiEntry("ledger-sheet.tsx"),
      },
      "decision-log/proposed": {
        title: "Proposed Decisions",
        entry: uiEntry("proposed-sheet.tsx"),
      },
    },
  }),
  install: ({ config }) => ({
    flows: [createDecisionLogFlow(config)],
  }),
});
