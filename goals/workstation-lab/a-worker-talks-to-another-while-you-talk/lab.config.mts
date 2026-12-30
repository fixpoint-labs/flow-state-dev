/**
 * The lab a lead-file control serves: the folder this process runs in, opened as `flow-state start`
 * opens one and built by the same start hook (`workstationApp`), on the control's edited copy of the
 * workers' tree (`GOAL_WORKERS_TREE`, an in-process override). `fsdev dev --config` serves it.
 */
import { workstationApp } from "../../../packages/workstation/server/app.ts";
import { openWorkstationFolder } from "../../../packages/workstation/server/kit.ts";

const tree = process.env.GOAL_WORKERS_TREE;
if (tree === undefined || tree === "") throw new Error("a-worker-talks lab: GOAL_WORKERS_TREE is unset");

/** The folder this process runs in, opened as `flow-state start` opens one. */
const opened = await openWorkstationFolder();

export default await workstationApp(opened, { tree });
