/** UX Studio: its page and the list beside it, with a tab on the left rail, its teammate's tool, a hook that hears a set of ideas come in, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { hearEnding } from "./heard";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", sidebars: "teammates.sidebars" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "ux-studio",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.taskSettled]: [hearEnding],
    [TEAMMATES.slots.pages]: { "ux-studio": { title: "UX Studio", icon: "lightbulb", entry: ui("main-page.tsx") } },
    [TEAMMATES.slots.sidebars]: { "ux-studio": { title: "UX Studio", icon: "lightbulb", waiting: "ux-studio/waiting", opens: "ux-studio", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
