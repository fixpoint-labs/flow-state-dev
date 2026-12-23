/** Budget Keeper: a row in the sidebar that opens the plugin's screen, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "budget-keeper",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/budget-keeper": { opens: "budget-keeper/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "budget-keeper/main": { title: "Budget Keeper", entry: ui("main-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
