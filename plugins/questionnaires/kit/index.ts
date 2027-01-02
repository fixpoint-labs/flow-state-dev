/** Questionnaires: its page, a button on a reply while a questionnaire has open questions, the flow behind them, and a teammate of its own that says which answer the user approved. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { ANSWERS, asked } from "./asked";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "questionnaires",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { questionnaires: { title: "Questionnaires", icon: "clipboard-check", waiting: "questionnaires/count", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { questionnaires: { title: "Use as an answer", icon: "clipboard-check", entry: ui("reply-button.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [ANSWERS]: asked },
  }),
  install: () => ({ flows: [createFlow()] }),
});
