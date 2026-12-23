/** Evidence Board: its page with a tab on the left rail, a button under each reply that takes it there, Analyst's tools, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "evidence-board",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      {
        [WORKFORCE.slots.uses]: [mixin],
        [TEAMMATES.slots.replyButtons]: { "evidence-board/weigh": { title: "Weigh the evidence", entry: ui("reply-button.tsx") } },
      },
      mainScreen(input, {
        slug: "evidence-board",
        title: "Evidence Board",
        icon: "scale",
        waiting: "evidence-board/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
