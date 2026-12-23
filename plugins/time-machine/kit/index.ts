/** Time Machine: a page in the main area, or a row that opens a sheet where Teammates has no pages, and the flow that keeps the user's links. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "time-machine",
  requires: [TEAMMATES],
  contributes: (input) =>
    mainScreen(input, {
      slug: "time-machine",
      title: "Time Machine",
      icon: "history",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("time-sheet.tsx"), row: ui("launch.tsx") },
    }),
  install: () => ({ flows: [createFlow()] }),
});
