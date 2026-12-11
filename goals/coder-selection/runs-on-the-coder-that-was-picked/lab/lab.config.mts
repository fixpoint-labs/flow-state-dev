/**
 * The Teammates lab leg a serves: the folder this process runs in, opened as `teammates start`
 * opens one and built by the same start hook (`teammatesApp`), with every coding harness scripted
 * (two models each, its answer naming the harness, model and access it ran with), the default
 * coder pinned by `TEAMMATES_HARNESS`, and each request taken as the user it is signed in as
 * (`signedInUser`, an in-process override), so a second principal can post. `fsdev dev --config`
 * serves it.
 */
import { openAppFolder } from "@flow-state-dev/app/host";
import { teammatesApp } from "../../../../packages/teammates/server/app.ts";
import { OLD_LAYOUT, teammatesKit } from "../../../../packages/teammates/server/kit.ts";
import { signedInUser } from "../../../teammates-lab/lab.mts";

/** The folder this process runs in, opened as `teammates start` opens one. */
const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: process.cwd(), principals: "single", oldLayout: OLD_LAYOUT });

export default await teammatesApp(opened, { user: signedInUser, scriptedHarnessStepMs: 200 });
