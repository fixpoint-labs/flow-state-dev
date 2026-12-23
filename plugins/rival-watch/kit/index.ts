/** Rival Watch: a row in the sidebar that opens the plugin's screen, and its flow with the morning check. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "rival-watch",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/rival-watch": { opens: "rival-watch/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "rival-watch/main": { title: "Rival Watch", entry: ui("main-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
