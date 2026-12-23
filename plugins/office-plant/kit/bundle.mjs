// ../../plugins/office-plant/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "office-plant",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/office-plant": { opens: "office-plant/plant", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "office-plant/plant": { title: "Office Plant", entry: ui("plant-sheet.tsx") } }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
