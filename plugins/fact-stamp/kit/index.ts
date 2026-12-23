/** Fact Stamp: its page in the main content area (a row and a sheet where Teammates has no pages), a button under each reply, Checker's tools, and the flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { ...MAIN_SCREEN_SLOTS, replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "fact-stamp",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      { [WORKFORCE.slots.uses]: [mixin], [TEAMMATES.slots.replyButtons]: { "fact-stamp": { title: "Check the facts", entry: ui("reply-button.tsx") } } },
      mainScreen(input, {
        slug: "fact-stamp",
        title: "Fact Stamp",
        icon: "list-checks",
        waiting: "fact-stamp/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("main-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
