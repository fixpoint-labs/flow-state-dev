/** Follow-ups: its page in the main area, a button under each reply, the flow behind them, and a teammate of its own that takes notes as a task and says what is open. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { KEEPER, keeper } from "./keeper";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "follow-ups",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "follow-ups": { title: "Follow-ups", icon: "list-checks", waiting: "follow-ups/needsYouCount", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "follow-ups": { title: "Find follow-ups", icon: "list-checks", entry: ui("reply-button.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [KEEPER]: keeper },
  }),
  install: () => ({ flows: [createFlow()] }),
});
