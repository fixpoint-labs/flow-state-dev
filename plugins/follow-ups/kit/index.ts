/** Follow-ups: its screen in the main area, or a sheet where Teammates has no pages, a button under each reply, and the flow behind them. It adds no teammate and no tools. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "follow-ups",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      mainScreen(input, {
        slug: "follow-ups",
        title: "Follow-ups",
        icon: "list-checks",
        waiting: "follow-ups/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
      { [TEAMMATES.slots.replyButtons]: { "follow-ups": { title: "Find follow-ups", entry: ui("reply-button.tsx") } } },
    ),
  install: () => ({ flows: [createFlow()] }),
});
