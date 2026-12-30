/**
 * Artifacts: a page for everything kept, with a list beside it, a tab for one conversation's, buttons under a reply,
 * a card in the conversation, Maker's tools, and the flow behind them.
 *
 * It declares two slots of its own: another plugin fills `artifacts.kinds` to add a kind, and
 * `artifacts.beside` to put a panel beside an open artifact.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { allKinds, besideSlot, kindsSlot } from "./kinds";
import { createMixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", sidebars: "teammates.sidebars", panelTabs: "teammates.panelTabs", replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "artifacts",
  slots: { kinds: kindsSlot, beside: besideSlot },
  requires: [TEAMMATES, WORKFORCE, CARDS],
  contributes: (input) =>
    ({
      [WORKFORCE.slots.uses]: [createMixin(allKinds(input.slots.kinds as never))],
      [TEAMMATES.slots.pages]: { artifacts: { title: "Artifacts", icon: "layers", entry: ui("main-page.tsx") } },
      [TEAMMATES.slots.sidebars]: { artifacts: { title: "Artifacts", icon: "layers", opens: "artifacts", entry: ui("main-list.tsx") } },
      [TEAMMATES.slots.panelTabs]: { artifacts: { title: "Artifacts", icon: "layers", entry: ui("conversation-tab.tsx") } },
      [TEAMMATES.slots.replyButtons]: { "artifacts/keep": { title: "Save to Artifacts", entry: ui("keep-button.tsx") } },
      [CARDS.slots.renderers]: { "data:artifacts:saved": { entry: ui("saved-card.tsx") } },
    }) as never,
  install: ({ slots }) => ({ flows: [createFlow(allKinds(slots.kinds as never))] }),
});
