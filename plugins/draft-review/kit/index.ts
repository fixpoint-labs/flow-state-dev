/** Draft Review: its page (or, where Teammates has no pages, a row and a sheet), a button under replies, and its flow. It adds nothing to any teammate. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "draft-review",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      mainScreen(input, {
        slug: "draft-review",
        title: "Draft Review",
        icon: "file-text",
        waiting: "draft-review/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
      { [TEAMMATES.slots.replyButtons]: { "draft-review": { title: "Review", entry: ui("reply-button.tsx") } } },
    ),
  install: () => ({ flows: [createFlow()] }),
});
