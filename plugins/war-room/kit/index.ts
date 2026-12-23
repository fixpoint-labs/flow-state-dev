/** War Room: its page, or a sheet where Teammates has no pages, its teammates' tools, what it notes when they start and end, and its flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin, onSettled, onStarted } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", started: "workforce.hooks.requestStarted", settled: "workforce.hooks.taskSettled" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "war-room",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) =>
    fills(
      {
        [WORKFORCE.slots.uses]: [mixin],
        [WORKFORCE.slots.started]: [onStarted],
        [WORKFORCE.slots.settled]: [onSettled],
      },
      mainScreen(input, {
        slug: "war-room",
        title: "War Room",
        icon: "flag",
        waiting: "war-room/waiting",
        page: ui("main-page.tsx"),
        fallback: { sheet: ui("room-sheet.tsx"), row: ui("launch.tsx") },
      }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
