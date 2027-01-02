/** UX Studio: its page and the list beside it, with a tab on the left rail, its teammate's tools, a hook that hears a set of ideas come in, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { hearEnding } from "./heard";
import { mixin } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "ux-studio",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.taskSettled]: [hearEnding],
    [WORKSTATION.slots.pages]: { "ux-studio": { title: "UX Studio", icon: "lightbulb", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "ux-studio": { title: "UX Studio", icon: "lightbulb", waiting: "ux-studio/waiting", opens: "ux-studio", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
