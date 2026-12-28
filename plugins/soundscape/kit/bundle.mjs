// ../../plugins/soundscape/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", panelTabs: "teammates.panelTabs" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "soundscape",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own. It opens nothing, so it can hold its own button.
    [TEAMMATES.slots.sectionItems]: { "workers/soundscape": { entry: ui("launch.tsx") } },
    [TEAMMATES.slots.panelTabs]: { soundscape: { title: "Soundscape", icon: "volume", entry: ui("panel.tsx") } }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
