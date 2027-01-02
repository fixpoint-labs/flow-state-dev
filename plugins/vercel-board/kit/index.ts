/** Vercel Board: the board's tools for one teammate that relays work, what others write there brought to it, and its panel. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { eventsFlow, RELAY } from "./events";
import { createFlow } from "./flow";
import { setupMixin } from "./setup";
import { boardConnector } from "./tools";

const WORKSTATION = { kitName: "workstation", slots: { panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", flows: "workforce.flows" } } as const;
const CONNECTORS = { kitName: "connectors", slots: { connectors: "connectors.connectors" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "vercel-board",
  requires: [WORKSTATION, WORKFORCE, CONNECTORS],
  contributes: () => {
    const board = boardConnector();
    return {
      // Off until a worker's file picks them: `mixins: { vercel-board: [tools] }`.
      [WORKFORCE.slots.uses]: [board.mixin, setupMixin(board)],
      [WORKFORCE.slots.flows]: { "vercel-board": (installation: WorkerInstallation) => [eventsFlow(installation)] },
      [CONNECTORS.slots.connectors]: { "vercel-board": board },
      [WORKSTATION.slots.panelTabs]: {
        "vercel-board-threads": { title: "Board", icon: "kanban", worker: RELAY, entry: ui("panel-board.tsx") },
        "vercel-board-connect": { title: "Connect other tools", icon: "link", worker: RELAY, entry: ui("panel-tools.tsx") },
      },
      [WORKSTATION.slots.sheets]: { "vercel-board-thread": { title: "Thread", entry: ui("sheet-thread.tsx") } },
    };
  },
  install: () => ({ flows: [createFlow(boardConnector())] }),
});
