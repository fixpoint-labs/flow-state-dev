/** The Office: a row in the sidebar that opens the drawn office. It keeps no data: the office is what Teammates already knows, drawn. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "the-office",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/the-office": { opens: "the-office/office", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "the-office/office": { title: "The Office", entry: ui("office-sheet.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
