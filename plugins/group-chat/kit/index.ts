/** Group Chat: its page with the chats listed beside it, its flow, and the hook that hears a teammate finish. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { groupChat } from "./flow";
import { KIND } from "./names";
import { hear } from "./turns";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows", hooks: { requestFinished: "workforce.hooks.requestFinished" } } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "group-chat",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.workerFlows]: { [KIND]: groupChat },
    [WORKFORCE.slots.hooks.requestFinished]: [hear],
    [WORKSTATION.slots.pages]: { "group-chat": { title: "Group Chat", icon: "message", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "group-chat": { title: "Group Chat", icon: "message", waiting: "group-chat/waiting", opens: "group-chat", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [] }),
});
