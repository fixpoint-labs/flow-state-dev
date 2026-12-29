/**
 * The second reviewer of `reviewer-plugin-from-an-install`, a plugin of its own beside the first-party one.
 *
 * It asks no model. It reports each added line that turns certificate checks off or runs text as code, and
 * nothing else, so a finding under its name is evidence that this plugin was asked and heard.
 */
import { defineKit, handler } from "@flow-state-dev/core";
import { z } from "zod";

const TEAMMATES_KIT = { kitName: "teammates", slots: { pullRequestReviewer: "teammates.pullRequestReviewer" } } as const;

const judge = handler({
  name: "goal-second-reviewer",
  inputSchema: z.object({ files: z.array(z.object({ path: z.string(), patch: z.string() })) }),
  outputSchema: z.object({ summary: z.string(), findings: z.array(z.object({ priority: z.enum(["P0", "P1", "P2", "P3"]), path: z.string(), line: z.number().int(), text: z.string() })) }),
  execute: ({ files }) => {
    const findings: Array<{ priority: "P0"; path: string; line: number; text: string }> = [];
    for (const { path, patch } of files) {
      let next = 0;
      for (const line of patch.split("\n")) {
        const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
        if (hunk !== null) next = Number(hunk[1]);
        else if (!line.startsWith("-") && !line.startsWith("\\")) {
          if (line.startsWith("+") && /rejectUnauthorized: false|\beval\(/.test(line)) findings.push({ priority: "P0", path, line: next, text: "Unsafe: take this line out." });
          next += 1;
        }
      }
    }
    return { summary: "", findings };
  },
});

export default defineKit({
  name: "goal-second-reviewer",
  requires: [TEAMMATES_KIT],
  contributes: () => ({ [TEAMMATES_KIT.slots.pullRequestReviewer]: [judge] }),
  install: () => ({ flows: [] }),
});
