/** Weekly Report: the report in the main content area, a button that keeps a reply for it, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "weekly-report",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      { [TEAMMATES.slots.replyButtons]: { "weekly-report/keep": { title: "Add to weekly report", entry: ui("reply-button.tsx") } } },
      mainScreen(input, { slug: "weekly-report", title: "Weekly Report", icon: "clipboard-check", page: ui("main-page.tsx"), fallback: { sheet: ui("report-sheet.tsx"), row: ui("launch.tsx") } }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
