/** Follow-ups: a row in the sidebar, the sheet it opens, a button under each reply, and the flow behind them. It adds no teammate and no tools. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets", replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "follow-ups",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/follow-ups": { opens: "follow-ups/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "follow-ups/main": { title: "Follow-ups", entry: ui("main-sheet.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "follow-ups": { title: "Find follow-ups", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
