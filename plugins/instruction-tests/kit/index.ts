/** Instruction Tests: its screen, a button under each reply that opens it, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "instruction-tests",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      { [TEAMMATES.slots.replyButtons]: { "instruction-tests/save": { title: "Save as test", entry: ui("reply-button.tsx") } } },
      mainScreen(input, {
        slug: "instruction-tests",
        title: "Instruction Tests",
        icon: "list-checks",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
