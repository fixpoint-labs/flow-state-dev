/** The Office: a page with the work you handed to your team. It keeps no data: it shows what Teammates already knows. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "the-office",
  requires: [TEAMMATES],
  contributes: (input) =>
    mainScreen(input, {
      slug: "the-office",
      title: "The Office",
      icon: "briefcase",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
    }),
  install: () => ({ flows: [] }),
});
