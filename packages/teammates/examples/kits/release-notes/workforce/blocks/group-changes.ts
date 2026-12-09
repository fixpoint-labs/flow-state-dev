import { handler, z } from "@flow-state-dev/teammates";
import { notesOf } from "../../lib/notes";

/** Sort a release's changes into Added, Changed and Fixed, and return the notes as Markdown. */
export default handler({
  name: "group-changes",
  description: "Group a release's changes into Added, Changed and Fixed, and return the release notes as Markdown.",
  inputSchema: z.object({
    version: z.string().describe("The release's version, such as 1.4.0."),
    changes: z.array(z.string()).describe("One line per change."),
  }),
  execute: async ({ version, changes }: { version: string; changes: string[] }) => ({ notes: notesOf(version, changes) }),
});
