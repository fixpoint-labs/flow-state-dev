/**
 * The lab legs 1 and 2 serve: the folder this process runs in, opened as `teammates start` opens
 * one and built by the same start hook (`teammatesApp`), on the goal's copy of its workers
 * (`GOAL_WORKERS_TREE`), with each request taken as the user it is signed in as (`signedInUser`,
 * an in-process override), so two users can share it. `fsdev dev --config` serves it.
 */
import { teammatesApp } from "../../../packages/teammates/server/app.ts";
import { openTeammatesFolder } from "../../../packages/teammates/server/kit.ts";
import { signedInUser } from "../lab.mts";

const tree = process.env.GOAL_WORKERS_TREE;
if (tree === undefined || tree === "") throw new Error("consults lab: GOAL_WORKERS_TREE is unset");

/** The folder this process runs in, opened as `teammates start` opens one. */
const opened = await openTeammatesFolder();

export default await teammatesApp(opened, { user: signedInUser, tree });
