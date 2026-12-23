/** Focus Group: a row in the sidebar that opens the record of what customers asked for, Moderator's tool, and the flow that reads feedback and releases. */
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
  name: "focus-group",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/focus-group": { opens: "focus-group/group", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "focus-group/group": { title: "Focus Group", entry: ui("group-sheet.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
