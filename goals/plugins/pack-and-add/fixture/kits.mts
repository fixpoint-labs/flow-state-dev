/**
 * App B's own kit: one keyed slot filled from `notes/*.md`, each file one note
 * under its base name, and a flow that answers with the slot's notes.
 */
import { z } from "zod";
import { defineFlow, defineKit, handler, slot } from "@flow-state-dev/core";

export const notes = defineKit({
  name: "notes",
  slots: {
    notes: slot.keyed(z.string(), {
      files: "notes/*.md",
      read: (file) => ({ [file.path.slice("notes/".length, -".md".length)]: `${file.plugin ?? file.scope}: ${file.text.trim()}` }),
    }),
  },
  install: ({ slots }) => ({
    flows: [
      defineFlow({
        kind: "notes-flow",
        actions: {
          read: handler({ name: "read", inputSchema: z.object({}).passthrough(), execute: () => ({ notes: { ...slots.notes } }) }),
        },
      } as never)(),
    ],
  }),
});
