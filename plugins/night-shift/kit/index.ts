/** The job list: its page, a sidebar line drawn while a job waits, the checker's tools, a hook that hears jobs end, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { hearEnding } from "./heard";
import { mixin } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sectionItems: "workstation.sectionItems" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "night-shift",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.taskSettled]: [hearEnding],
    [WORKSTATION.slots.pages]: { "night-shift": { title: "Job List", icon: "clock", waiting: "night-shift/waiting", entry: ui("list-page.tsx") } },
    // The page's count is kept on the server, which doesn't hear a question a teammate puts midway. This line is drawn only while one waits.
    [WORKSTATION.slots.sectionItems]: { "workers/night-shift": { entry: ui("waits.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
