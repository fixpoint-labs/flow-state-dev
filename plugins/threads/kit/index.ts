/**
 * The Threads plugin: *Start thread* under a teammate's reply opens a side conversation with that
 * teammate about that reply, in a sheet, and a *Threads* tab lists them. It adds no tool.
 *
 * The kits it needs are named inline, so the packed bundle imports only what every host supplies.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { holdToUser, threadsMixin } from "./brief";
import { threadsFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { replyButtons: "workstation.replyButtons", panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", requestStarted: "workforce.hooks.requestStarted" } } as const;

/** The path of a UI fill in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "threads",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [threadsMixin],
    [WORKFORCE.slots.requestStarted]: [holdToUser],
    [WORKSTATION.slots.replyButtons]: { threads: { title: "Start thread", icon: "message", entry: ui("thread-button.tsx") } },
    [WORKSTATION.slots.panelTabs]: { threads: { title: "Threads", icon: "message", entry: ui("threads-tab.tsx") } },
    [WORKSTATION.slots.sheets]: { "threads/thread": { title: "Thread", entry: ui("thread.tsx") } },
  }),
  install: () => ({ flows: [threadsFlow] }),
});
