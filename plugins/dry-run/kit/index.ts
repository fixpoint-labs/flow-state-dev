/** Dry Run: a row in the sidebar that opens the plan, a button under a reply that holds one, and the flow that checks it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets", replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "dry-run",
  requires: [TEAMMATES],
  contributes: () => ({
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/dry-run": { opens: "dry-run/plan", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "dry-run/plan": { title: "Dry Run", entry: ui("plan-sheet.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "dry-run": { title: "Check this plan", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
