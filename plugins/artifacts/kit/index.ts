/**
 * Artifacts: a page for everything kept, a tab for one conversation's, buttons under a reply,
 * a card in the conversation, Maker's tools, and the flow behind them.
 *
 * It declares one slot of its own, `artifacts.kinds`: another plugin fills it to add a kind.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createFlow } from "./flow";
import { allKinds, kindsSlot } from "./kinds";
import { createMixin } from "./mixin";

const TEAMMATES = { kitName: "teammates", slots: { pages: "teammates.pages", panelTabs: "teammates.panelTabs", replyButtons: "teammates.replyButtons" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "artifacts",
  slots: { kinds: kindsSlot },
  requires: [TEAMMATES, WORKFORCE, CARDS],
  contributes: (input) =>
    ({
      [WORKFORCE.slots.uses]: [createMixin(allKinds(input.slots.kinds as never))],
      [TEAMMATES.slots.pages]: { artifacts: { title: "Artifacts", icon: "layers", entry: ui("main-page.tsx") } },
      [TEAMMATES.slots.panelTabs]: { artifacts: { title: "Artifacts", icon: "layers", entry: ui("conversation-tab.tsx") } },
      [TEAMMATES.slots.replyButtons]: { "artifacts/keep": { title: "Save to Artifacts", entry: ui("keep-button.tsx") } },
      [CARDS.slots.renderers]: { "data:artifacts:saved": { entry: ui("saved-card.tsx") } },
    }) as never,
  install: ({ slots }) => ({ flows: [createFlow(allKinds(slots.kinds as never))] }),
});
