/**
 * The fixture app's command, `closure`: `createAppCli` with nothing of its
 * own, so `init`, `start`, `doctor`, `add`, `pack` and `share` are the ones
 * every app has. `start` serves the fixture host over the folder it opens.
 *
 *   tsx app.mts <command> [args]
 *
 * `CLOSURE_PRINCIPALS=multi` declares the host multi-principal;
 * `CLOSURE_GIT=1` passes `gitRepository: true`.
 */
import { createAppCli } from "@flow-state-dev/app/host";
import { buildHost } from "./host.mts";
import { relay } from "./kits.mts";

const principals = process.env.CLOSURE_PRINCIPALS === "multi" ? "multi" : "single";

await createAppCli({
  app: "closure",
  kit: relay,
  defaultFolder: "~/closure",
  principals,
  gitRepository: process.env.CLOSURE_GIT === "1",
  start: (opened) => buildHost({ workingRoot: opened.workingRoot, principals }) as never,
}).run();
