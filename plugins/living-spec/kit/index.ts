/** Living Spec: its screen in the main content area (or a sheet, where Teammates has no pages for plugins), its teammate's tools, and its flow. */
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
  name: "living-spec",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      { [WORKFORCE.slots.uses]: [mixin] },
      mainScreen(input, {
        slug: "living-spec",
        title: "Living Spec",
        icon: "circle-check",
        waiting: "living-spec/broken",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("spec-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
