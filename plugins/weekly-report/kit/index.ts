/** Weekly Report: its page in the main content area with the list of reports beside it, and its flow, which has last week's report ready. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", sidebars: "teammates.sidebars" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "weekly-report",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "weekly-report": { title: "Weekly Report", icon: "calendar", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.sidebars]: { "weekly-report": { title: "Weekly Report", icon: "calendar", opens: "weekly-report", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
