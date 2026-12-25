/**
 * The fixture app's command, `skills`: `createAppCli` with nothing of its
 * own, so `init`, `start`, `add`, `pack` and `share` are the ones every app
 * has. `start` serves the fixture host over the folder it opens.
 *
 *   tsx app.mts <command> [args]
 */
import { z } from "zod";
import { defineKit } from "@flow-state-dev/core";
import { createAppCli } from "@flow-state-dev/app/host";
import { buildHost } from "./host.mts";

/** The app's settings kit: no settings. */
const settings = defineKit({ name: "skills-app", config: z.object({}).strict(), install: () => ({ flows: [] }) });

await createAppCli({
  app: "skills",
  kit: settings,
  defaultFolder: "~/skills",
  principals: "single",
  start: (opened) => buildHost(opened.workingRoot) as never,
}).run();
