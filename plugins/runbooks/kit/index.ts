/** Runbooks: its page with a list beside it (or a sidebar entry and a sheet), a button under a reply, the hook that hears a step's task end, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { hearEnding } from "./heard";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "runbooks",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      {
        [WORKFORCE.slots.uses]: [mixin],
        [WORKFORCE.slots.taskSettled]: [hearEnding],
        [TEAMMATES.slots.replyButtons]: { "runbooks/from-reply": { title: "Make a runbook", entry: ui("reply-button.tsx") } },
      },
      mainScreen(input, {
        slug: "runbooks",
        title: "Runbooks",
        icon: "list-checks",
        waiting: "runbooks/waiting",
        page: ui("main-page.tsx"),
        sidebar: ui("main-list.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
