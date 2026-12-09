import { defineCapability, defineKit, workforce } from "@flow-state-dev/teammates";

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

/** Every teammate uses the house style: the capability goes in the workforce kit's `uses` slot. */
export default defineKit({
  name: "release-notes",
  requires: [workforce],
  contributes: () => ({ [workforce.slots.uses]: [houseStyle] }),
  install: () => ({ flows: [] }),
});
