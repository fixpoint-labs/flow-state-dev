/** Soundscape: a row in the sidebar and the sheet it opens. Everything happens in the page, so nothing is installed on the server. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "soundscape",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/soundscape": { opens: "soundscape/listen", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "soundscape/listen": { title: "Soundscape", entry: ui("listen-sheet.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
