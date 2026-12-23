/** Office Plant: a daily review of the team's work, and a plant in the sidebar that opens it. It stores nothing: both draw what Teammates already knows. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { fills, hasPages, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "office-plant",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      mainScreen(input, {
        slug: "office-plant",
        title: "Office Plant",
        icon: "list-checks",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("plant-sheet.tsx"), row: ui("launch.tsx") },
      }),
      // The plant stays in the sidebar beside a page too: it is the sign that something waits.
      hasPages(input) ? { [TEAMMATES.slots.sectionItems]: { "workers/office-plant": { page: "office-plant", entry: ui("launch.tsx") } } } : {},
    ),
  install: () => ({ flows: [] }),
});
