/** Questionnaires: its page, a button under a reply while a questionnaire has open questions, and the flow behind them. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "questionnaires",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { questionnaires: { title: "Questionnaires", icon: "clipboard-check", waiting: "questionnaires/count", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.replyButtons]: { questionnaires: { title: "Use as an answer", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
