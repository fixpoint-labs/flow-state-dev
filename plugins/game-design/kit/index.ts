/** Game Design: a page with the games, a card for a conversation, the maker's tools, and the plugin's flow. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { turnEnded } from "./hook";
import { mixin } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", requestFinished: "workforce.hooks.requestFinished" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "game-design",
  requires: [WORKSTATION, WORKFORCE, CARDS],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    [WORKFORCE.slots.requestFinished]: [turnEnded],
    [WORKSTATION.slots.pages]: { "game-design": { title: "Game Design", icon: "map-pin", entry: ui("games-page.tsx") } },
    [CARDS.slots.renderers]: { "data:game-design:game": { entry: ui("game-card.tsx") } },
  }),
  install: () => ({ flows: [createFlow()] }),
});
