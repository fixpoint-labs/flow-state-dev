/** Security Review: its page with a tab on the left rail, or a sidebar row and a sheet where Teammates has no pages, and the flow behind them. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "security-review",
  requires: [TEAMMATES],
  contributes: (input) =>
    mainScreen(input, {
      slug: "security-review",
      title: "Security Review",
      icon: "shield",
      waiting: "security-review/waiting",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
    }),
  install: () => ({ flows: [createFlow()] }),
});
