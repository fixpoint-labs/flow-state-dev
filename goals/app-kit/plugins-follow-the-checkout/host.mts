/**
 * The goal's `flow-state start`: the app kit's `createAppCli` as `packages/workstation/cli/bin.ts`
 * builds it, with one thing swapped through `workstationApp`'s override: the checkout whose
 * `plugins/` it lists and follows is `GOAL_PLUGINS`, a scratch clone, so the goal can pull into it.
 * `GOAL_PAGES` names the built pages it serves. Started through `start.mjs`.
 */
import { createAppCli } from "@flow-state-dev/app/host";
import { workstation } from "../../../packages/workstation/kit.mts";
import { workstationApp } from "../../../packages/workstation/server/app.ts";
import { OLD_LAYOUT } from "../../../packages/workstation/server/kit.ts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`plugins-follow-the-checkout host: ${key} is unset`);
  return value;
};

await createAppCli({
  app: "workstation",
  kit: workstation,
  defaultFolder: "~/Workstation",
  oldLayout: OLD_LAYOUT,
  pages: need("GOAL_PAGES"),
  gitRepository: true,
  start: (opened) => workstationApp(opened, { plugins: need("GOAL_PLUGINS") }),
}).run(process.argv);
