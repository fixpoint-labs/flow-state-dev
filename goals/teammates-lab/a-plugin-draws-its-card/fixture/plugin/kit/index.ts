/**
 * The goal's plugin kit: a `showStage` tool that writes a `stage-cards:stage` data item, and the
 * renderer fill that draws that item as a card in the conversation (the app kit's
 * `item-renderers.renderers`, keyed `data:<dataType>`). Kit refs are inline, as a packed plugin's are.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit, defineMixin, handler } from "@flow-state-dev/core";
import { z } from "zod";

const WORKFORCE_KIT = { kitName: "workforce", slots: { uses: "workforce.uses" } } as const;
const ITEM_RENDERERS_KIT = { kitName: "item-renderers", slots: { renderers: "item-renderers.renderers" } } as const;

const showStage = handler({
  name: "showStage",
  description: "Show one stage of the game's development as a card in the conversation.",
  inputSchema: z.object({
    title: z.string().min(1).describe("The card's title, exactly as the person gave it."),
    stage: z.enum(["concept", "prototype", "playtest", "lessons"]).describe("Which stage the card is."),
  }),
  outputSchema: z.object({ shown: z.boolean() }),
  execute: async (input, ctx) => {
    ctx.emit.data("stage-cards:stage", { title: input.title, stage: input.stage });
    return { shown: true };
  },
});

const ui = (file: string) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);

export default defineKit({
  name: "stage-cards",
  requires: [WORKFORCE_KIT, ITEM_RENDERERS_KIT],
  contributes: () => ({
    [WORKFORCE_KIT.slots.uses]: [defineMixin({ name: "stageCards", presets: { tools: { tools: [showStage] } } })],
    [ITEM_RENDERERS_KIT.slots.renderers]: {
      "data:stage-cards:stage": { entry: ui("stage-card.tsx") }, // renderer-fill
    },
  }),
  install: () => ({ flows: [] }),
});
