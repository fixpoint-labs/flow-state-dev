/** Weekly Report: an entry in the sidebar that opens the report, a button that keeps a reply for it, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets", replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "weekly-report",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/weekly-report": { opens: "weekly-report/main", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "weekly-report/main": { title: "Weekly Report", entry: ui("report-sheet.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "weekly-report/keep": { title: "Add to weekly report", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
