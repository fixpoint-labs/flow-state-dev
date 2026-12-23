/** Prototype Wall: the wall in the main content area, a card for a conversation, the three builders' tools, and the wall's flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { taskEnded, turnEnded } from "./hook";
import { fills, MAIN_SCREEN_SLOTS, mainScreen } from "./main-screen";
import { mixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", requestFinished: "workforce.hooks.requestFinished", taskSettled: "workforce.hooks.taskSettled" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "prototype-wall",
  requires: [TEAMMATES, WORKFORCE, CARDS],
  contributes: (input) =>
    fills(
      {
        [WORKFORCE.slots.uses]: [mixin],
        [WORKFORCE.slots.requestFinished]: [turnEnded],
        [WORKFORCE.slots.taskSettled]: [taskEnded],
        [CARDS.slots.renderers]: { "data:prototype-wall:versions": { entry: ui("versions-card.tsx") } },
      },
      mainScreen(input, { slug: "prototype-wall", title: "Prototype Wall", icon: "layout-grid", page: ui("wall-page.tsx"), fallback: { sheet: ui("wall-sheet.tsx"), row: ui("launch.tsx") } }),
    ),
  install: () => ({ flows: [createFlow()] }),
});
