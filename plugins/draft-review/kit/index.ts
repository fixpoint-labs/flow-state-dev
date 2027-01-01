/** Draft Review: its page with the drafts listed beside it, a button under replies, its flow, and a teammate of its own that takes a text as a task. It adds no tool to anyone. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { INBOX, inbox } from "./intake";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars", replyButtons: "workstation.replyButtons" } } as const;

const WORKFORCE = { kitName: "workforce", slots: { workerFlows: "workforce.workerFlows" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "draft-review",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "draft-review": { title: "Draft Review", icon: "file-text", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "draft-review": { title: "Draft Review", icon: "file-text", waiting: "draft-review/waiting", opens: "draft-review", entry: ui("main-list.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "draft-review": { title: "Review", icon: "file-text", entry: ui("reply-button.tsx") } },
    [WORKFORCE.slots.workerFlows]: { [INBOX]: inbox },
  }),
  install: () => ({ flows: [createFlow()] }),
});
