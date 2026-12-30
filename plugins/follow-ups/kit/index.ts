/** Follow-ups: its page in the main area, a button under each reply, and the flow behind them. It adds no teammate and no tools. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "follow-ups",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "follow-ups": { title: "Follow-ups", icon: "list-checks", waiting: "follow-ups/waiting", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "follow-ups": { title: "Find follow-ups", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
