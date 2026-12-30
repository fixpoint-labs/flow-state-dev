/**
 * The Workstation lab as the closure's j2-workstation scene serves it: the folder this process runs
 * in, opened as `flow-state start` opens one and built by the same start hook (`workstationApp`),
 * with only the model scripted (`scripts.mts`, an in-process override; the run pins
 * `WORKSTATION_MODEL=test/scripted`) and every coding worker on harness-manager's scripted coder.
 * The run serves it twice with `fsdev dev --config`, and swaps the host's store line to Postgres
 * as each process loads it (`run.mts`).
 */
import { workstationApp } from "../../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../../packages/workstation/server/kit.ts";
import { labModels } from "./scripts.mts";

/** The folder this process runs in, opened as `flow-state start` opens one. */
const opened = await openWorkstationFolder();

export default await workstationApp(opened, {
  modelResolver: labModels(/You are (Chief of Staff|chief-of-staff)[,.]/i, "teammates.cursor"),
  scriptedHarnessStepMs: 50,
});
