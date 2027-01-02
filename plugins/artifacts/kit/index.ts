/**
 * Artifacts: a page for everything kept, with a list beside it, a tab for one conversation's, buttons under a reply,
 * a card in the conversation, each artifact to name after an `@`, Maker's tools, and the flows behind them.
 *
 * It declares two slots of its own: another plugin fills `artifacts.kinds` to add a kind, and
 * `artifacts.beside` to put a panel beside an open artifact.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { createHearEnding } from "./coders";
import { createFlow } from "./flow";
import { allKinds, besideSlot, kindsSlot } from "./kinds";
import { mentions, mentionsFlow } from "./mentions";
import { createMixin } from "./mixin";

const WORKSTATION = { kitName: "workstation", slots: { pages: "workstation.pages", sidebars: "workstation.sidebars", panelTabs: "workstation.panelTabs", replyButtons: "workstation.replyButtons", mentions: "workstation.mentions" } } as const;
const WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", taskSettled: "workforce.hooks.taskSettled" } } as const;
const CARDS = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

/** A screen's file in this plugin's `ui/`. */
const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "artifacts",
  slots: { kinds: kindsSlot, beside: besideSlot },
  requires: [WORKSTATION, WORKFORCE, CARDS],
  contributes: (input) =>
    ({
      [WORKFORCE.slots.uses]: [createMixin(allKinds(input.slots.kinds as never))],
      [WORKFORCE.slots.taskSettled]: [createHearEnding(allKinds(input.slots.kinds as never))],
      [WORKSTATION.slots.pages]: { artifacts: { title: "Artifacts", icon: "layers", entry: ui("main-page.tsx") } },
      [WORKSTATION.slots.sidebars]: { artifacts: { title: "Artifacts", icon: "layers", opens: "artifacts", entry: ui("main-list.tsx") } },
      [WORKSTATION.slots.panelTabs]: { artifacts: { title: "Artifacts", icon: "layers", entry: ui("conversation-tab.tsx") } },
      [WORKSTATION.slots.replyButtons]: {
        "artifacts/keep": { title: "Save to Artifacts", icon: "layers", entry: ui("keep-button.tsx") },
        "artifacts/next": { title: "Save as the next version", icon: "history", entry: ui("next-button.tsx") },
      },
      [WORKSTATION.slots.mentions]: { artifacts: mentions },
      [CARDS.slots.renderers]: { "data:artifacts:saved": { entry: ui("saved-card.tsx") } },
    }) as never,
  install: ({ slots }) => ({ flows: [createFlow(allKinds(slots.kinds as never)), mentionsFlow] }),
});
