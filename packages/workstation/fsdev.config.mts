/**
 * The Workstation server as `fsdev dev --app @flow-state-dev/workstation/app` serves it: the folder fsdev
 * runs in, opened as `flow-state start` opens one (`openWorkstationFolder`), and built by the
 * same start hook (`server/app.ts`). In a checkout, `pnpm --filter @flow-state-dev/workstation dev` runs
 * fsdev from the repository root, so it opens the root's `.flow-state/`, and serves it with the
 * DevTool beside the pages. A goal runs it in a scratch folder. `flow-state start` doesn't load this file.
 */
import { workstationApp } from "./server/app.ts";
import { openWorkstationFolder } from "./server/kit.ts";

export default await workstationApp(await openWorkstationFolder());
