/** Budget Keeper: its screen, as a page or a sheet, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "budget-keeper",
  requires: [TEAMMATES],
  contributes: (input) =>
    mainScreen(input, {
      slug: "budget-keeper",
      title: "Budget Keeper",
      icon: "wallet",
      waiting: "budget-keeper/waiting",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
    }),
  install: () => ({ flows: [createFlow()] }),
});
