/** Dry Run: the screen with the plan, a button under a reply that holds one, and the flow that checks it. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "dry-run",
  requires: [TEAMMATES],
  contributes: (input) =>
    fills(
      mainScreen(input, { slug: "dry-run", title: "Dry Run", icon: "circle-help", waiting: "dry-run/waiting", page: ui("main-page.tsx"), fallback: { sheet: ui("plan-sheet.tsx"), row: ui("launch.tsx") } }),
      { [TEAMMATES.slots.replyButtons]: { "dry-run": { title: "Check this plan", entry: ui("reply-button.tsx") } } },
    ),
  install: () => ({ flows: [createFlow()] }),
});
