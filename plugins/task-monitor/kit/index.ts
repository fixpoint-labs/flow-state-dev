/** Task Monitor: a page on the left rail, a button under each reply, the sheet it opens, and the hook that watches. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { watch } from "./watch";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sheets: "workstation.sheets", replyButtons: "workstation.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { hooks: { requestFinished: "workforce.hooks.requestFinished" } } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "task-monitor",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.hooks.requestFinished]: [watch],
    [WORKSTATION.slots.pages]: { "task-monitor": { title: "Task Monitor", icon: "target", waiting: "task-monitor/waiting", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sheets]: { "task-monitor/report": { title: "Look into this", entry: ui("report-sheet.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "task-monitor": { title: "Look into this", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
