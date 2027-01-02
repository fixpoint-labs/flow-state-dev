/** Notion: its own MCP tools for its teammate, and tabs in that teammate's panel. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { notionConnector } from "./tools";

const WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const CONNECTORS = { kitName: "connectors", slots: { connectors: "connectors.connectors" } } as const;

/** The one teammate whose panel has the tabs. */
const worker = "notion.assistant";
/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "notion",
  requires: [WORKSTATION, WORKFORCE, CONNECTORS],
  contributes: () => {
    const notion = notionConnector();
    return {
      // Off until a worker's file picks it: `mixins: { notion: [tools] }`.
      [WORKFORCE.slots.uses]: [notion.mixin],
      [CONNECTORS.slots.connectors]: { notion },
      [WORKSTATION.slots.panelTabs]: {
        "notion-recent": { title: "Recent pages", order: 1, icon: "history", worker, entry: ui("panel-recent.tsx") },
        "notion-pinned": { title: "Pinned pages", order: 2, icon: "star", worker, entry: ui("panel-pinned.tsx") },
        "notion-changes": { title: "Changes in Notion", order: 3, icon: "clipboard-list", worker, entry: ui("panel-changes.tsx") },
      },
      [WORKSTATION.slots.sheets]: { "notion-page": { title: "Page", entry: ui("sheet-page.tsx") } },
    };
  },
  install: () => ({ flows: [createFlow(notionConnector())] }),
});
