/**
 * The lab this goal serves: the folder this process runs in, opened as `teammates start` opens one
 * and built by the same start hook (`teammatesApp`), every coding agent on the scripted harness and
 * a silent request taken as interrupted late, so a restarted server leaves the stopped run's row to
 * be read (`goals/lib/task-signals.mts`). `fsdev dev --config` serves it.
 */
import { teammatesApp } from "../../../packages/teammates/server/app.ts";
import { openTeammatesFolder } from "../../../packages/teammates/server/kit.ts";
import { STALE_THRESHOLD_MS, STEP_MS } from "../../lib/task-signals.mts";

export default await teammatesApp(await openTeammatesFolder(), { scriptedHarnessStepMs: STEP_MS, staleThresholdMs: STALE_THRESHOLD_MS });
