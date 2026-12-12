/**
 * Teammates for a goal whose coding workers run on harness-manager's scripted coder: the folder
 * this process runs in, opened as `teammates start` opens one and built by the same start hook,
 * with the scripted coder set as the in-process override (`scriptedHarnessStepMs`), its steps
 * `GOAL_HARNESS_STEP_MS` apart (default 2000). `fsdev dev --config` serves it
 * (`../lab.mts`'s `startTeammates`, for any goal that asks for `GOAL_HARNESS=stub`).
 */
import { teammatesApp } from "../../../packages/teammates/server/app.ts";
import { openTeammatesFolder } from "../../../packages/teammates/server/kit.ts";

/** The folder this process runs in, opened as `teammates start` opens one. */
const opened = await openTeammatesFolder();

export default await teammatesApp(opened, { scriptedHarnessStepMs: Number(process.env.GOAL_HARNESS_STEP_MS ?? 2_000) });
