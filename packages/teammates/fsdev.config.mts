/**
 * The Teammates server as `fsdev dev --app @flow-state-dev/teammates/app` serves it: the folder fsdev
 * runs in, opened as `teammates start` opens one (`openTeammatesFolder`), and built by the
 * same start hook (`server/app.ts`). In a checkout, `pnpm --filter @flow-state-dev/teammates dev`
 * serves it with the DevTool beside the pages. `teammates start` itself doesn't load this file.
 */
import { teammatesApp } from "./server/app.ts";
import { openTeammatesFolder } from "./server/kit.ts";

export default await teammatesApp(await openTeammatesFolder());
