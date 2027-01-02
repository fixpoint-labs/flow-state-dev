/** Music Studio: its page and the list beside it, with a tab on the left rail, its teammate's tools, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mixin } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "music-studio",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKSTATION.slots.pages]: { "music-studio": { title: "Music Studio", icon: "volume", entry: ui("main-page.tsx") } },
    [WORKSTATION.slots.sidebars]: { "music-studio": { title: "Music Studio", icon: "volume", waiting: "music-studio/waiting", opens: "music-studio", entry: ui("main-list.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
