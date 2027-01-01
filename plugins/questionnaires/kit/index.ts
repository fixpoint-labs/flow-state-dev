/** Questionnaires: its page, a button on a reply while a questionnaire has open questions, and the flow behind them. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "questionnaires",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { questionnaires: { title: "Questionnaires", icon: "clipboard-check", waiting: "questionnaires/count", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { questionnaires: { title: "Use as an answer", icon: "clipboard-check", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
