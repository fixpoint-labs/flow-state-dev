/** Feedback Log: its page with a tab on the rail, a button under each reply, the flow behind them, and a teammate of its own that takes feedback and answers what people ask for. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { INBOX, inbox } from "./inbox";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "feedback-log",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "feedback-log": { title: "Feedback Log", icon: "quote", waiting: "feedback-log/waiting", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "feedback-log": { title: "Add to Feedback Log", icon: "quote", entry: ui("reply-button.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [INBOX]: inbox },
  }),
  install: () => ({ flows: [createFlow()] }),
});
