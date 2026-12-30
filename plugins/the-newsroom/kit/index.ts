/** The Newsroom: a row in the sidebar that opens the plugin's screen, its teammate's tools, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "the-newsroom",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/the-newsroom": { opens: "the-newsroom/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "the-newsroom/main": { title: "The Newsroom", entry: ui("main-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
