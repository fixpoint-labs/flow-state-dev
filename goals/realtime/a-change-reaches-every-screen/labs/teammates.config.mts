/**
 * The Teammates lab as the closure's j2-teammates scene serves it: the folder this process runs
 * in, opened as `teammates start` opens one and built by the same start hook (`teammatesApp`),
 * with only the model scripted (`scripts.mts`, an in-process override; the run pins
 * `TEAMMATES_MODEL=test/scripted`) and every coding worker on harness-manager's scripted coder.
 * The run serves it twice with `fsdev dev --config`, and swaps the host's store line to Postgres
 * as each process loads it (`run.mts`).
 */
import { openAppFolder } from "@flow-state-dev/app/host";
import { teammatesApp } from "../../../../packages/teammates/server/app.ts";
import { OLD_LAYOUT, teammatesKit } from "../../../../packages/teammates/server/kit.ts";
import { labModels } from "./scripts.mts";

/** The folder this process runs in, opened as `teammates start` opens one. */
const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: process.cwd(), principals: "single", oldLayout: OLD_LAYOUT });

export default await teammatesApp(opened, {
  modelResolver: labModels(/You are (Chief of Staff|chief-of-staff)[,.]/i, "teammates.coder"),
  scriptedHarnessStepMs: 50,
});
