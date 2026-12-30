/** Soundscape: a row in the sidebar that starts and stops it, and a tab in the panel beside the conversation. Everything happens in the page, so nothing is installed on the server. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

const WORKSTATION = { kitName: "workstation", slots: { sectionItems: "workstation.sectionItems", panelTabs: "workstation.panelTabs" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "soundscape",
  requires: [WORKSTATION],
  contributes: () => ({
    // An item of Workstation's own Team section: one row, no heading of its own. It opens nothing, so it can hold its own button.
    [WORKSTATION.slots.sectionItems]: { "workers/soundscape": { entry: ui("launch.tsx") } },
    [WORKSTATION.slots.panelTabs]: { soundscape: { title: "Soundscape", icon: "volume", entry: ui("panel.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
