/** The job list: its page in the main content area, or a sidebar row and a sheet where Teammates has no pages; the checker's tools, a hook that hears jobs end, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { hearEnding } from "./heard";
import { fills, hasPages, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "night-shift",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      { [WORKFORCE.slots.uses]: [mixin], [WORKFORCE.slots.taskSettled]: [hearEnding] },
      mainScreen(input, {
        slug: "night-shift",
        title: "Job List",
        icon: "clock",
        waiting: "night-shift/waiting",
        page: ui("list-page.tsx"),
        fallback: { sheet: ui("list-sheet.tsx"), row: ui("launch.tsx") },
      }),
      // The page's count is kept on the server, which doesn't hear a question a teammate puts midway. This line is drawn only while one waits.
      hasPages(input) ? { [MAIN_SCREEN_SLOTS.sectionItems]: { "workers/night-shift": { entry: ui("waits.tsx") } } } : {},
    ),
  install: () => ({ flows: [createFlow()] }),
});
