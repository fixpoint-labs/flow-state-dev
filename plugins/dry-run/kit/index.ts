/** Dry Run: the screen with the plan, a button under a reply that holds one, and the flow that checks it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", replyButtons: "workstation.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "dry-run",
  requires: [WORKSTATION],
  contributes: () => ({
    [WORKSTATION.slots.pages]: { "dry-run": { title: "Dry Run", icon: "circle-help", waiting: "dry-run/waiting", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.replyButtons]: { "dry-run": { title: "Check this plan", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
