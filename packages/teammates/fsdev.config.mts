/**
 * The Teammates server as `fsdev dev --app @flow-state-dev/teammates/app` serves it: the folder fsdev
 * runs in, opened by the app kit as `teammates start` opens one (`openAppFolder`), and built by the
 * same start hook (`server/app.ts`). In a checkout, `pnpm --filter @flow-state-dev/teammates dev`
 * serves it with the DevTool beside the pages. `teammates start` itself doesn't load this file.
 */
import { openAppFolder } from "@flow-state-dev/app/host";
import { teammatesApp } from "./server/app.ts";
import { OLD_LAYOUT, teammatesKit } from "./server/kit.ts";

const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: process.cwd(), principals: "single", oldLayout: OLD_LAYOUT });

export default await teammatesApp(opened);
