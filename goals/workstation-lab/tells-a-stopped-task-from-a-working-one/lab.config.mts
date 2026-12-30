/**
 * The lab this goal serves: the folder this process runs in, opened as `flow-state start` opens one
 * and built by the same start hook (`workstationApp`), every coding agent on the scripted harness and
 * a silent request taken as interrupted late, so a restarted server leaves the stopped run's row to
 * be read (`goals/lib/task-signals.mts`). `fsdev dev --config` serves it.
 */
import { workstationApp } from "../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../packages/workstation/server/kit.ts";
import { STALE_THRESHOLD_MS, STEP_MS } from "../../lib/task-signals.mts";

export default await workstationApp(await openWorkstationFolder(), { scriptedHarnessStepMs: STEP_MS, staleThresholdMs: STALE_THRESHOLD_MS });
