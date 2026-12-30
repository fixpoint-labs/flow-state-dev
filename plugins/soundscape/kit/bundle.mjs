// ../../plugins/soundscape/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
var WORKSTATION = { kitName: "workstation", slots: { sectionItems: "workstation.sectionItems", panelTabs: "workstation.panelTabs" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "soundscape",
  requires: [WORKSTATION],
  contributes: () => ({
    // An item of Workstation's own Team section: one row, no heading of its own. It opens nothing, so it can hold its own button.
    [WORKSTATION.slots.sectionItems]: { "workers/soundscape": { entry: ui("launch.tsx") } },
    [WORKSTATION.slots.panelTabs]: { soundscape: { title: "Soundscape", icon: "volume", entry: ui("panel.tsx") } }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
