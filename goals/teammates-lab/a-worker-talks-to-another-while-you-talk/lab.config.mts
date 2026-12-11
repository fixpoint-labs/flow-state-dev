/**
 * The lab a lead-file control serves: the folder this process runs in, opened as `teammates start`
 * opens one and built by the same start hook (`teammatesApp`), on the control's edited copy of the
 * workers' tree (`GOAL_WORKERS_TREE`, an in-process override). `fsdev dev --config` serves it.
 */
import { openAppFolder } from "@flow-state-dev/app/host";
import { teammatesApp } from "../../../packages/teammates/server/app.ts";
import { OLD_LAYOUT, teammatesKit } from "../../../packages/teammates/server/kit.ts";

const tree = process.env.GOAL_WORKERS_TREE;
if (tree === undefined || tree === "") throw new Error("a-worker-talks lab: GOAL_WORKERS_TREE is unset");

/** The folder this process runs in, opened as `teammates start` opens one. */
const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: process.cwd(), principals: "single", oldLayout: OLD_LAYOUT });

export default await teammatesApp(opened, { tree });
