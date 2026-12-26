/** Voice Print: a page with its tab (or a row and a sheet, where Teammates has no pages), a button under replies, the rules in teammates' instructions, and its flow. */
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
  name: "voice-print",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      {
        [WORKFORCE.slots.uses]: [mixin],
        [TEAMMATES.slots.replyButtons]: { "voice-print": { title: "Edit as mine", entry: ui("reply-button.tsx") } },
      },
      mainScreen(input, {
        slug: "voice-print",
        title: "Voice Print",
        icon: "pencil",
        waiting: "voice-print/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
