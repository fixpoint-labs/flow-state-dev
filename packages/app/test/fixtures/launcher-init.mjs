// FIX-3156: a small app's `init`, run as a launcher runs it: with the process's own io (no io
// given), so a launcher channel, when there is one, is where trust's question goes.
import { z } from "zod";
import { createAppCli } from "../../src/host/cli/cli.ts";

const cli = createAppCli({
  app: "note-app",
  kit: { kitName: "note-app", configSchema: z.object({ title: z.string().default("Notes") }).strict() },
  defaultFolder: process.env.FIXTURE_DEFAULT_FOLDER,
  start: () => {
    throw new Error("not started here");
  },
});
await cli.run(["init", process.env.FIXTURE_FOLDER]);
