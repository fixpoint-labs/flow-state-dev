/** Rival Watch: its screen in the main content area (a sheet where Teammates has no pages), and its flow with the morning check. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { mainScreen, MAIN_SCREEN_SLOTS } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "rival-watch",
  requires: [TEAMMATES],
  contributes: (input) =>
    mainScreen(input, {
      slug: "rival-watch",
      title: "Rival Watch",
      icon: "globe",
      waiting: "rival-watch/waiting",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
    }),
  install: () => ({ flows: [createFlow()] }),
});
