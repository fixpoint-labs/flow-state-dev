import { defineCapability, defineTeammatesKit } from "@flow-state-dev/teammates";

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

export default defineTeammatesKit({ uses: [houseStyle] });
