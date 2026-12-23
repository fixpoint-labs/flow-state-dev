// ../../plugins/the-office/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "the-office",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/the-office": { opens: "the-office/office", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "the-office/office": { title: "The Office", entry: ui("office-sheet.tsx") } }
  }),
  install: () => ({ flows: [] })
});
export {
  index_default as default
};
