/**
 * The Teammates server, as fsdev loads it: the app folder `TEAMMATES_APP` names (default: the folder
 * fsdev runs in), opened by `openTeammatesApp`, which reads its settings and the `TEAMMATES_*`
 * variables over them. `teammates start` serves this file through `fsdev dev`'s app hook
 * (`server/start.ts`); in a checkout, `pnpm --filter @flow-state-dev/teammates dev` serves it with the
 * DevTool beside the pages.
 *
 * `GOAL_HARNESS=stub` is for goal checks only: every coding worker runs on a scripted harness whose
 * steps are `GOAL_HARNESS_STEP_MS` apart (default 2000).
 */
import { openTeammatesApp } from "./server/open.ts";

const app = await openTeammatesApp(
  process.env.TEAMMATES_APP ?? process.cwd(),
  process.env.GOAL_HARNESS === "stub" ? { scriptedHarnessStepMs: Number(process.env.GOAL_HARNESS_STEP_MS ?? 2_000) } : {},
);

export default app.state;
