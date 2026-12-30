/** War Room: its page, its teammates' tools, what it notes when they start and end, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin, onSettled, onStarted } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", started: "workforce.hooks.requestStarted", settled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "war-room",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.started]: [onStarted],
    [WORKFORCE.slots.settled]: [onSettled],
    [WORKSTATION.slots.pages]: { "war-room": { title: "War Room", icon: "flag", waiting: "war-room/waiting", entry: ui("main-page.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
