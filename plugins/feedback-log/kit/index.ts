/** Feedback Log: its page with a tab on the rail (or a row and a sheet), a button under each reply, and the flow behind them. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "feedback-log",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      { [TEAMMATES.slots.replyButtons]: { "feedback-log": { title: "Add to Feedback Log", entry: ui("reply-button.tsx") } } },
      mainScreen(input, {
        slug: "feedback-log",
        title: "Feedback Log",
        icon: "quote",
        waiting: "feedback-log/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
