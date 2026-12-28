/** Dry Run: the screen with the plan, a button under a reply that holds one, and the flow that checks it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "dry-run",
  requires: [TEAMMATES],
  contributes: () => ({
    [TEAMMATES.slots.pages]: { "dry-run": { title: "Dry Run", icon: "circle-help", waiting: "dry-run/waiting", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.replyButtons]: { "dry-run": { title: "Check this plan", entry: ui("reply-button.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
