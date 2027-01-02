/** Rival Watch: its page in the main content area, its flow with the morning check, and a teammate of its own that says what changed. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { teammate, WATCHER } from "./teammate";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "rival-watch",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "rival-watch": { title: "Rival Watch", icon: "globe", waiting: "rival-watch/waiting", entry: ui("main-page.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [WATCHER]: teammate },
  }),
  install: () => ({ flows: [createFlow()] }),
});
