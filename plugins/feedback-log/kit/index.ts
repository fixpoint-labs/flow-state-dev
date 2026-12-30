/** Feedback Log: its page with a tab on the rail, a button under each reply, and the flow behind them. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "feedback-log",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "feedback-log": { title: "Feedback Log", icon: "quote", waiting: "feedback-log/waiting", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "feedback-log": { title: "Add to Feedback Log", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
