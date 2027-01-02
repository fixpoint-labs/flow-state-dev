/** Linear: its own MCP tools for its teammate, cards for what it finds, and tabs in that teammate's panel. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { linearConnector } from "./tools";

const WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const CONNECTORS = { kitName: "connectors", slots: { connectors: "connectors.connectors" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** The one teammate whose panel has the tabs. */
const worker = "linear.assistant";
/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "linear",
  requires: [WORKSTATION, WORKFORCE, CONNECTORS, CARDS],
  contributes: () => {
    const linear = linearConnector();
    return {
      // Off until a worker's file picks it: `mixins: { linear: [tools] }`.
      [WORKFORCE.slots.uses]: [linear.mixin],
      [CONNECTORS.slots.connectors]: { linear },
      [WORKSTATION.slots.panelTabs]: {
        "linear-recent": { title: "Recent issues", order: 1, icon: "history", worker, entry: ui("panel-recent.tsx") },
        "linear-pinned": { title: "Pinned issues", order: 2, icon: "star", worker, entry: ui("panel-pinned.tsx") },
        "linear-changes": { title: "Changes in Linear", order: 3, icon: "clipboard-list", worker, entry: ui("panel-changes.tsx") },
      },
      [WORKSTATION.slots.sheets]: { "linear-issue": { title: "Issue", entry: ui("sheet-issue.tsx") } },
      [CARDS.slots.renderers]: Object.fromEntries(["issues", "issue", "progress", "activity", "change"].map((name) => [`data:linear:${name}`, { entry: ui(`card-${name}.tsx`) }])),
    };
  },
  install: () => ({ flows: [createFlow(linearConnector())] }),
});
