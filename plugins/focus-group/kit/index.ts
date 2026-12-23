/** Focus Group: a page with the record of what customers asked for, Moderator's tool, and the flow that reads feedback and releases. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "focus-group",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      { [WORKFORCE.slots.uses]: [mixin] },
      mainScreen(input, {
        slug: "focus-group",
        title: "Focus Group",
        icon: "quote",
        waiting: "focus-group/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
