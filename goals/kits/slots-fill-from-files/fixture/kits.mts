/**
 * The goal's fixture kits.
 *
 * - `notes` declares one keyed slot filled from `notes/*.md`. Each file is one
 *   note under its base name, read as `<scope>: <first line>`. A file whose
 *   text starts `REJECT` makes the reader reject; a line `see: <path>` makes it
 *   ask for that neighbour and append its text. Its flow answers with the slot.
 * - `strict` (listed when `GOAL_CASE=required-slot`) declares a required slot
 *   nothing fills.
 */
import { z } from "zod";
import { defineFlow, defineKit, handler, slot } from "@flow-state-dev/core";

export const notes = defineKit({
  name: "notes",
  slots: {
    notes: slot.keyed(z.string(), {
      files: "notes/*.md",
      read: async (file) => {
        if (file.text.startsWith("REJECT")) throw new Error(`"${file.path}" has no title line`);
        const [first = "", ...rest] = file.text.split("\n");
        const see = rest.find((line) => line.startsWith("see: "))?.slice("see: ".length).trim();
        const extra = see === undefined ? "" : ` + ${(await file.neighbour(see)).trim()}`;
        const name = file.path.slice("notes/".length, -".md".length);
        return { [name]: `${file.scope}: ${first.trim()}${extra}` };
      },
    }),
  },
  install: ({ slots }) => ({
    flows: [
      defineFlow({
        kind: "notes-flow",
        actions: {
          read: handler({ name: "read", inputSchema: z.object({}).passthrough(), execute: () => ({ notes: { ...slots.notes } }) }),
        },
      })(),
    ],
  }),
});

export const strict = defineKit({
  name: "strict",
  slots: { rules: slot.list(z.string(), { files: "rules/*.md", read: (file) => file.text, required: true }) },
  install: () => ({ flows: [] }),
});
