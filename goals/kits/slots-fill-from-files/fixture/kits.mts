/**
 * The goal's fixture kits.
 *
 * - `notes` declares one keyed slot filled from `notes/*.md`. Each file is one
 *   note under its base name, read as `<scope>: <first line>`. A file whose
 *   text starts `REJECT` makes the reader reject; a line `see: <path>` makes it
 *   ask for that neighbour and append its text. It also declares a hooks slot
 *   filled from `hooks/*.json` (`{ <point>: <label> }`), each label a block
 *   that records it ran. Its one flow places `noted` only, and answers with
 *   the notes, the labels that ran, and where each hook fill came from.
 * - `strict` (listed when `GOAL_CASE=required-slot`) declares a required slot
 *   nothing fills.
 */
import { z } from "zod";
import { defineFlow, defineHook, defineKit, handler, sequencer, slot } from "@flow-state-dev/core";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";

const noted = defineHook({ name: "goal.noted", inputSchema: z.any() });
const quiet = defineHook({ name: "goal.quiet", inputSchema: z.any() });
/** The labels of the hook fills that ran in this process. */
const ran: string[] = [];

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
    hooks: slot.hooks(
      { noted, quiet },
      {
        files: "hooks/*.json",
        read: (file) =>
          Object.fromEntries(
            Object.entries(JSON.parse(file.text) as Record<string, string>).map(([point, label]) => [
              point,
              handler({ name: label, inputSchema: z.any(), execute: () => (ran.push(label), {}) }),
            ]),
          ),
      },
    ),
  },
  install: ({ slots }) => ({
    flows: [
      defineFlow({
        kind: "notes-flow",
        session: { [SESSION_HOOK_FILLS]: slots.hooks },
        actions: {
          read: sequencer({ name: "read", inputSchema: z.object({}).passthrough() })
            .tap(noted.block)
            .step(
              handler({
                name: "served",
                inputSchema: z.any(),
                execute: () => ({
                  notes: { ...slots.notes },
                  ran: [...ran],
                  hookFrom: slots.hooks.map((fill) => `${fill.origin?.plugin ?? fill.origin?.scope}:${fill.origin?.path}`),
                }),
              }),
            ),
        },
      } as never)(),
    ],
  }),
});

export const strict = defineKit({
  name: "strict",
  slots: { rules: slot.list(z.string(), { files: "rules/*.md", read: (file) => file.text, required: true }) },
  install: () => ({ flows: [] }),
});
