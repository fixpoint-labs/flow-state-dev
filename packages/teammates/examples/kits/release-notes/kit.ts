import { defineCapability, defineFlow, defineKit, handler, workforce, z } from "@flow-state-dev/teammates";
import { notesOf } from "./lib/notes";

/** The house style for release notes, in every teammate's context. */
const houseStyle = defineCapability({
  name: "releaseNotesStyle",
  presets: {
    style: {
      context:
        "Release notes follow the house style: one line per change, written for a user rather than " +
        "for the team, in the present tense, saying what they can now do or what changed for them. " +
        "No ticket numbers and no internal names.",
    },
    default: ["style"],
  },
});

/** What the Release notes page calls: the changes in, the notes out, grouped as the tool groups them. */
const drafts = defineFlow({
  kind: "release-notes-drafts",
  actions: {
    draft: {
      block: handler({
        name: "draft-release-notes",
        description: "Group a release's changes into Added, Changed and Fixed, as Markdown notes.",
        inputSchema: z.object({ version: z.string().trim().min(1), changes: z.array(z.string()) }),
        outputSchema: z.object({ notes: z.string() }),
        execute: async ({ version, changes }: { version: string; changes: string[] }) => ({ notes: notesOf(version, changes) }),
      }),
    },
  },
})({ id: "release-notes-drafts" });

/** Every teammate uses the house style (the workforce kit's `uses` slot); the kit serves the flow its Release notes page calls. */
export default defineKit({
  name: "release-notes",
  requires: [workforce],
  contributes: () => ({ [workforce.slots.uses]: [houseStyle] }),
  install: () => ({ flows: [drafts] }),
});
