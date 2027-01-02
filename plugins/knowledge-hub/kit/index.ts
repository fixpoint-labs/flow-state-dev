/** Knowledge Hub: its page with a list of its own beside it, a button on each reply, each note to name after an `@`, the flows behind them, and a teammate that keeps things and looks them up. It hears conversations and tasks end, and tells every teammate what the hub covers. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { LIBRARIAN, librarian } from "./librarian";
import { hear } from "./listen";
import { knowsHub } from "./overview";
import { mentions, mentionsFlow } from "./mentions";
import { takeResult } from "./results";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars", replyButtons: "workstation.replyButtons", mentions: "workstation.mentions" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows", uses: "workforce.uses", requestFinished: "workforce.hooks.requestFinished", taskSettled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
const TAB = { title: "Knowledge Hub", icon: "book-open" } as const;

export default defineKit({
  name: "knowledge-hub",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "knowledge-hub": { ...TAB, entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "knowledge-hub": { ...TAB, waiting: "knowledge-hub/needsYouCount", opens: "knowledge-hub", entry: ui("main-list.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "knowledge-hub": { title: "Keep in Knowledge Hub", icon: TAB.icon, entry: ui("reply-button.tsx") } },
    [WORKSTATION.slots.mentions]: { "knowledge-hub": mentions },
    [WORKFORCE.slots.workerFlows]: { [LIBRARIAN]: librarian },
    [WORKFORCE.slots.uses]: [knowsHub],
    [WORKFORCE.slots.requestFinished]: [hear],
    [WORKFORCE.slots.taskSettled]: [takeResult],
  }),
  install: () => ({ flows: [createFlow(), mentionsFlow] }),
});
