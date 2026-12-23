/** Questionnaires: its page (a sheet where Teammates has no pages), a button under a reply while a questionnaire has open questions, and the flow behind them. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "questionnaires",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      { [TEAMMATES.slots.replyButtons]: { questionnaires: { title: "Use as an answer", entry: ui("reply-button.tsx") } } },
      mainScreen(input, {
        slug: "questionnaires",
        title: "Questionnaires",
        icon: "clipboard-check",
        waiting: "questionnaires/count",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
