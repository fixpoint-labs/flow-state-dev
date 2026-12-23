/** Office Plant: a plant in the sidebar, and the sheet that opens from it. It stores nothing: both draw what Teammates already knows. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "office-plant",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/office-plant": { opens: "office-plant/plant", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "office-plant/plant": { title: "Office Plant", entry: ui("plant-sheet.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
