/** Time Machine: a row in the sidebar that opens the slider, and the flow that keeps the user's links. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "time-machine",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/time-machine": { opens: "time-machine/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "time-machine/main": { title: "Time Machine", entry: ui("time-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
