/** Evidence Board: a row in the sidebar that opens the board, a button under each reply that sends it there, Analyst's tools, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets", replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "evidence-board",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/evidence-board": { opens: "evidence-board/board", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "evidence-board/board": { title: "Evidence Board", entry: ui("board-sheet.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "evidence-board/weigh": { title: "Weigh the evidence", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
